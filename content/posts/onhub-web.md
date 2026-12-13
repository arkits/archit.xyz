+++
title = "onhub-web: A Raspberry Pi That Watches My Wifi"
date = "2021-02-09"
thumbnail = "/img/onhub-web/web-ui.jpg"
author = "Archit"
description = "Three weeks in January 2021 spent pulling per-device traffic out of Google Wifi's private API, once a second, into SQLite, Prometheus and Grafana."
tags = ["networking", "observability", "prometheus", "grafana", "react", "golang", "raspberry-pi"]
+++

Back in January 2021, I had a Google Wifi mesh running at home and a simple question its mobile app couldn't answer: *which device on my network is saturating our bandwidth at 10 p.m.?*

Google's official app came frustratingly close. If you tapped into an individual device, it showed live upload and download rates, yet the moment you backed out of that screen, those numbers vanished forever. There was no historical chart, no retention, and no way to look back after a video call stuttered to see what had spiked five minutes earlier.

Still, if the mobile app could display per-device throughput in real time, those numbers had to be coming from an API somewhere. A bit of searching turned up a [community Postman collection](https://documenter.getpostman.com/view/7490211/SzzdD1pF?version=latest) documenting Google's private cloud management service, codenamed **Foyer**. Over three weeks that January, I built `onhub-web`: a small Go service running on a Raspberry Pi 4 that polls Foyer once every second and records every single sample into SQLite, Prometheus, and Grafana.

{{< figure src="/img/onhub-web/web-ui.jpg" class="wide" alt="onhub-web's dark web UI: a header reading 18 devices connected, 21.95 KB/s download and 58.77 KB/s upload, a stacked area chart of the last 30 seconds of traffic, and a table of devices with upload, download, connection type and IP address" caption="The web UI on January 26, 2021. Two device names were redacted in my original screenshot." >}}

## What Google's app knows behind the scenes

Foyer lives at `googlehomefoyer-pa.googleapis.com`, and two REST endpoints exposed everything I needed:

- `GET /v2/groups/{system_id}/stations` returns the full roster of client devices that have ever associated with the mesh.
- `GET /v2/groups/{system_id}/realtimeMetrics` returns instantaneous whole-network throughput alongside per-device transmit and receive speeds.

Here is a trimmed example matching the exact JSON structure `onhub-web` unmarshals (with synthetic names and numbers):

```json
{
  "groupTraffic": { "transmitSpeedBps": "60180", "receiveSpeedBps": "22476" },
  "stationMetrics": [
    {
      "station": {
        "friendlyName": "living-room-tv",
        "connectionType": "WIRELESS",
        "ipAddresses": ["192.168.86.41"],
        "connected": true
      },
      "traffic": { "transmitSpeedBps": "408", "receiveSpeedBps": "224" }
    }
  ]
}
```

Two quirks in that payload bit me during week one. First, despite the `Bps` suffix, all four speed fields are serialized as JSON *strings* representing bytes per second, so every consumer has to parse integers out of strings. Second, the boolean `connected` flag turned out to be surprisingly unreliable for telling whether a device was actually active on Wi-Fi. After filtering on `station.connected` initially, I landed a commit a week later (*"more accurate way for determining connected"*) switching the check to whether Foyer currently lists at least one assigned IP address for the station:

```go
func isStationConnected(station models.Station) bool {
	return len(station.IPAddresses) >= 1
}
```

(My actual function in the repo takes five extra lines of `if / else` to return that exact boolean.)

## Borrowing the official OnHub app's OAuth identity

Because Foyer is an internal Google API rather than a public developer platform, you cannot authenticate against it with a standard Google Cloud OAuth client. Foyer expects a token minted specifically for Google's first-party `com.google.OnHub` mobile app, which takes a two-step token exchange:

{{< figure src="/img/onhub-web/token.svg" class="wide" alt="Sequence diagram. onhub-web sends a refresh token and the OnHub app's client ID to oauth2/v4/token and gets an access token. It sends that access token with app_id com.google.OnHub and the accesspoints and clouddevices scopes to issuetoken and gets an API token with an expiry. It caches that token, then calls the Foyer API with it." >}}

1. First, `onhub-web` posts a long-lived user refresh token to `www.googleapis.com/oauth2/v4/token` using client ID `936475272427` (the OnHub Android app's client ID) to obtain a short-lived Google OAuth access token.
2. Next, it exchanges that access token at `oauthaccountmanager.googleapis.com/v1/issuetoken` with `app_id=com.google.OnHub` and scopes `accesspoints` and `clouddevices`, receiving back the Foyer bearer token along with an `expiresIn` timestamp (also formatted as a string).

`onhub-web` caches that bearer token in memory and refreshes it five seconds ahead of expiration (accompanied by a comment reading *"Reduce the expiry time... just in case :)"*). Only the initial refresh token lives in `config.yaml`, captured once manually during setup. Piggybacking on a first-party app ID is the only way through the door, and it comes with an obvious caveat: because Google never published Foyer for third parties, they could change or shut down the endpoint any Tuesday without notice.

## Polling once a second without drifting (or leaking goroutines)

Everything runs inside a single self-contained binary on a Raspberry Pi 4 under Ubuntu Server:

{{< figure src="/img/onhub-web/architecture.svg" class="wide" alt="Architecture diagram. Google's OAuth endpoints and the Foyer API feed a Raspberry Pi running onhub-web, which holds a token cache, a poller, a SQLite or Postgres database and a gin web server on port 4209. The browser, Prometheus and Grafana read from the gin server." >}}

My first polling loop was the naive synchronous sequence: fetch metrics, write to SQLite, `time.Sleep(1s)`, repeat. Because Foyer normally takes ~450 ms to answer (and occasionally stalls for several seconds), a synchronous loop actually polled once every 1.5 to 4 seconds, stretching the time axis whenever Google's backend hiccuped. On February 6, I switched each tick to spawn its own goroutine so the ticker could go right back to sleeping on a steady 1-second cadence:

```go
for {
	timeStart := time.Now()
	go collectAndPersistNetworkMetrics(timeStart)
	time.Sleep(viper.GetDuration("network_metrics.poll_rate_ms") * time.Millisecond)
}
```

With that change, an occasional 2.6-second response from Google runs concurrently in its own lane without delaying subsequent one-second samples:

{{< figure src="/img/onhub-web/poll.svg" class="wide" alt="Timeline of seven polls one second apart. Six finish in about 0.4 seconds. The one started at 21:00:03 takes 2.6 seconds and runs in a second lane alongside the polls at 21:00:04 and 21:00:05. Each poll writes a database row with its start time in Unix seconds as the ID." >}}

The very next morning's commit added the crucial safety valve that fire-and-forget goroutines demand: Go's default `http.Client` has *no request timeout*, meaning a single hung TCP socket blocks its goroutine forever, and when you spawn a fresh goroutine every second, hung connections pile up fast. Setting `Timeout: 10 * time.Second` on the HTTP client capped in-flight stragglers cleanly.

That same commit also fixed an embarrassing config bug from week one. My example `config.yaml` documented the setting as `poll_rate_seconds: 1`, whereas the Go code actually queried `viper.GetDuration("network_metrics.poll_rate")`. Because Viper quietly returns `0` for missing keys, anyone using the sample config file got a `0 ms` sleep and hammered Google's API in a tight unthrottled loop as fast as TLS responses came back!

## Storing every raw JSON blob (and why I wouldn't do that again)

Every successful Foyer poll inserts one row into the database using the Unix timestamp (in seconds) when the poll started as its primary key, storing the entire decoded response marshaled straight back into a single JSON text column:

```go
type StoredNetworkMetric struct {
	gorm.Model
	ID                string `gorm:"primaryKey;unique;not null"`
	NetworkMetricJSON string `gorm:"not null"`
}
```

At one row per second with zero retention pruning, that table accumulates **86,400 JSON blobs per day** (~2.6 million rows a month). Meanwhile, the React dashboard polls `/ohw/api/network-metrics` once a second for the latest 30 rows, forcing the Raspberry Pi to query and JSON-unmarshal 30 full network snapshots every single second just to redraw one rolling 30-second chart (alongside a `skip` query parameter that the HTTP handler parses and completely ignores).

Looking back at the code now, there is a subtle timestamp bug in that chart too: the frontend plots each row's `created_at` database insertion time rather than the `timeStart` Unix timestamp when the request went out, shifting slow 2.6-second polls slightly to the right on the graph. None of those shortcuts mattered for a single user on a local Pi, though if I built it today I would extract the two integers per station that actually matter and skip storing raw JSON blobs altogether. (SQLite was the default store, joined by optional Postgres support in the final week.)

## Live view in React, long-term history in Prometheus and Grafana

For quick live checks, a React 17 single-page app (Material UI, MobX, and Recharts, bundled directly into the Go binary via [packr](https://github.com/gobuffalo/packr) for single-file deployment) serves a real-time dashboard on port `4209`:

- A summary header showing active device count and aggregate download/upload throughput.
- A rolling 30-second stacked area chart (download in green, upload in purple).
- A sortable live device table listing per-station bandwidth, wireless/wired connection type, and LAN IP.

The built-in React UI answers *"what is eating bandwidth right this second?"*, while Prometheus and Grafana handle *"what happened at 10 p.m. last Tuesday?"*. Exposing `/ohw/api/metrics` via the [VictoriaMetrics `metrics`](https://github.com/VictoriaMetrics/metrics) package updates six core gauges/histograms on every poll:

| Prometheus metric | Description |
| --- | --- |
| `network_metrics_rx`, `network_metrics_tx` | Aggregate mesh download and upload throughput (bytes/sec) |
| `station_network_metrics_rx` | Per-device download rate, labeled by `friendly_name` |
| `station_network_metrics_tx` | Per-device upload rate, labeled by `friendly_name` |
| `connected_stations` | Count of stations currently holding an IPv4/IPv6 address |
| `network_metrics_poll_duration` | Round-trip Foyer API latency |

Adding a Gin middleware for `http_requests_duration_seconds` plus automatic Go runtime stats gave us full service observability out of the box, wired up through a `docker-compose.yaml` running Prometheus 2.24 (scraping at a 1-second interval) and Grafana 7.0 alongside a versioned dashboard (`docs/monitoring/grafana-dashboard.json`):

{{< figure src="/img/onhub-web/grafana.jpg" class="wide" alt="Grafana dashboard covering 20:50 to 00:53 on January 25 into 26, 2021. Panels show network download peaking near 2.3 MB/s with upload far lower, per-device download lines, goroutine count, memory, network metrics polling duration averaging 479 ms with one spike near 5 seconds, 19 connected stations, and the incoming HTTP request rate." caption="Four hours of real household traffic on the night of January 25, 2021." >}}

That Grafana view finally gave me everything the Google Wifi app hid: multi-hour download bursts passing 2 MB/s immediately attributed to the exact laptop or TV responsible, 19 simultaneous active stations on the mesh (more than I would have guessed), and Foyer API latency averaging 479 ms with occasional 5-second spikes. The one schema choice I would change in Prometheus is keying device series by `friendly_name` rather than MAC/station ID, since renaming a phone in the Google Home app silently forks its historical time series in two.

## Deploying to the Pi (and overkill with Nomad)

Day-to-day deployments were two tiny shell scripts: `scripts/make_pi.sh` built the React production bundle and cross-compiled the Go server for `GOOS=linux GOARCH=arm64`, and `deploy_pi.sh` stopped the running process over SSH, `scp`'d the single packed binary across the LAN, and relaunched it writing to `service.log`. My 44th and final commit on February 9 (`"experiment deployment with nomad"`) wrapped that single Raspberry Pi binary inside a HashiCorp [Nomad](https://www.nomadproject.io/) job spec using `raw_exec`, which was an entertainingly disproportionate amount of cluster orchestration for one process on one board in a closet.

## Looking back

All told, `onhub-web` was a 44-commit sprint between January 19 and February 9, 2021, totaling roughly 1,000 lines of Go and 900 lines of JavaScript. It remained strictly read-only by design, never attempting to pause devices or mutate router settings, and hasn't needed a commit since (though I haven't tested whether Google's Foyer endpoints still honor the OnHub token handshake five years later).

If I kept one lesson from it, it is how far a tiny Go bridge gets you when it does nothing more than poll an undocumented API once a second and hand the numbers over to Prometheus and Grafana.

The archive lives at [github.com/arkits/onhub-web](https://github.com/arkits/onhub-web).
