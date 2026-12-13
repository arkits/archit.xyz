+++
title = "onhub-web: A Raspberry Pi That Watches My Wifi"
date = "2021-02-09"
thumbnail = "/img/onhub-web/web-ui.jpg"
author = "Archit"
description = "Three weeks in January 2021 spent pulling per-device traffic out of Google Wifi's private API, once a second, into SQLite, Prometheus and Grafana."
tags = ["networking", "observability", "prometheus", "grafana", "react", "golang", "raspberry-pi"]
+++

In January 2021 I had a Google Wifi mesh at home and a question it couldn't answer: what is eating the bandwidth at 10 pm?

The Google Wifi app could almost answer it. Tap into a device and you get its live upload and download speed. Leave the screen and the numbers are gone. There was no history, no graph and no way to compare one evening with another.

The app has to get those numbers from somewhere, though. That somewhere is a Google API called Foyer, and someone had already mapped it in a [public Postman collection](https://documenter.getpostman.com/view/7490211/SzzdD1pF?version=latest). So over three weeks I wrote onhub-web, a Go server on a Raspberry Pi that asks Foyer for the same numbers once a second and keeps every answer.

{{< figure src="/img/onhub-web/web-ui.jpg" class="wide" alt="onhub-web's dark web UI: a header reading 18 devices connected, 21.95 KB/s download and 58.77 KB/s upload, a stacked area chart of the last 30 seconds of traffic, and a table of devices with upload, download, connection type and IP address" caption="The web UI on January 26, 2021. Two device names are blacked out in the original screenshot." >}}

## The app knows more than it shows

Foyer lives at `googlehomefoyer-pa.googleapis.com`. Two endpoints did all the work for me:

- `GET /v2/groups/{system_id}/stations` lists every device that has ever joined the network.
- `GET /v2/groups/{system_id}/realtimeMetrics` gives the whole network's current speed plus a speed for each station.

A trimmed `realtimeMetrics` response looks like this. I made up the names and numbers. The shape is the one onhub-web decodes.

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

Two things in there tripped me up. The speeds are bytes per second, sent as strings, so every consumer has to parse them. And `connected` turned out to be a weaker signal than it looks. The first version filtered on it. A week later, in a commit titled "more accurate way for determining connected", I switched to counting a station as connected if it has at least one IP address. The comment I left says there are "multiple indicators" and the IP list "is the most accurate":

```go
func isStationConnected(station models.Station) bool {
	return len(station.IPAddresses) >= 1
}
```

The real function is five lines longer and does the same thing.

## Signing in as someone else's app

Foyer doesn't take a normal Google sign-in. It wants a token issued to Google's own OnHub app, and getting one takes two trades.

{{< figure src="/img/onhub-web/token.svg" class="wide" alt="Sequence diagram. onhub-web sends a refresh token and the OnHub app's client ID to oauth2/v4/token and gets an access token. It sends that access token with app_id com.google.OnHub and the accesspoints and clouddevices scopes to issuetoken and gets an API token with an expiry. It caches that token, then calls the Foyer API with it." >}}

First, a refresh token goes to `www.googleapis.com/oauth2/v4/token` along with client ID `936475272427`, which belongs to the OnHub app. Back comes a short-lived access token. Then that access token goes to `oauthaccountmanager.googleapis.com/v1/issuetoken` with `app_id=com.google.OnHub` and two scopes, `accesspoints` and `clouddevices`. Back comes the token Foyer accepts, with an `expiresIn` that is also a string.

onhub-web keeps that token in memory and swaps it out 5 seconds before it expires. The comment in the code reads "Reduce the expiry time... just in case :)". The refresh token is the only secret in `config.yaml`, and you get it once, by hand.

Borrowing the official app's identity is the only way in, and it means the whole project rests on an API Google never published. They could change it tomorrow and owe me nothing.

## One request a second

Everything lives in one binary on a Raspberry Pi 4 running Ubuntu Server.

{{< figure src="/img/onhub-web/architecture.svg" class="wide" alt="Architecture diagram. Google's OAuth endpoints and the Foyer API feed a Raspberry Pi running onhub-web, which holds a token cache, a poller, a SQLite or Postgres database and a gin web server on port 4209. The browser, Prometheus and Grafana read from the gin server." >}}

The first version of the poller was the obvious loop: fetch, save, sleep, repeat. On February 6 I changed it so each tick starts its own goroutine and the loop goes straight back to sleep:

```go
for {
	timeStart := time.Now()
	go collectAndPersistNetworkMetrics(timeStart)
	time.Sleep(viper.GetDuration("network_metrics.poll_rate_ms") * time.Millisecond)
}
```

Now a slow answer from Google no longer pushes every later poll back. It runs alongside them.

{{< figure src="/img/onhub-web/poll.svg" class="wide" alt="Timeline of seven polls one second apart. Six finish in about 0.4 seconds. The one started at 21:00:03 takes 2.6 seconds and runs in a second lane alongside the polls at 21:00:04 and 21:00:05. Each poll writes a database row with its start time in Unix seconds as the ID." >}}

The next morning's commit added the line this design needs. Go's default `http.Client` has no timeout, so a request that never comes back holds its goroutine forever, and with a new goroutine every second those pile up. `Timeout: time.Second * 10` caps that.

The same commit that moved to goroutines also fixed a mismatch from the first week. The sample config called the setting `poll_rate_seconds: 1`. The code read `network_metrics.poll_rate`, a key that didn't exist, and Viper returns zero for a missing key. Anyone who copied the sample got a sleep of 0 ms and a poller that hit Google as fast as Google answered.

## Every answer, kept

Each successful poll becomes one database row. The row's ID is the Unix second the poll started, and its only other column is the whole decoded response marshalled back to JSON:

```go
type StoredNetworkMetric struct {
	gorm.Model
	ID                string `gorm:"primaryKey;unique;not null"`
	NetworkMetricJSON string `gorm:"not null"`
}
```

That is 86,400 rows a day, roughly 2.6 million a month, and nothing ever deleted one. The UI asks `/ohw/api/network-metrics` for the newest 30 rows every second, which means the server decodes 30 JSON blobs every second to draw one chart. The handler also accepts a `skip` parameter and then ignores it.

There's a smaller wart too. The chart plots each row's `created_at`, which is when the insert happened, not when the poll started. The slow poll in the timeline above gets drawn 2.6 seconds to the right of where it belongs.

None of this hurt on a Pi with one user. If I did it again I'd store the two numbers the chart needs per station and throw the rest away. SQLite was the default. Postgres support arrived on February 9, the last week of the project.

## The web UI

The frontend is React 17 with Material UI, MobX for state and Recharts for the graph. `create-react-app` builds it, and [packr](https://github.com/gobuffalo/packr) packs the build into the Go binary, so deploying means copying one file. The page has three parts:

- A banner with the number of connected devices and the total download and upload right now.
- A stacked area chart of the last 30 seconds, download in green and upload in purple.
- A table of connected devices with their speeds, connection type and IP. Every column sorts. The screenshot is sorted by download.

It's a live view. It answers "what is busy right now" well and "what was busy last Tuesday" not at all. Prometheus covers that one.

## Grafana for the history

`/ohw/api/metrics` serves Prometheus text through the [VictoriaMetrics metrics](https://github.com/VictoriaMetrics/metrics) package. Every poll updates these:

| Metric | What it is |
| --- | --- |
| `network_metrics_rx`, `network_metrics_tx` | Whole-network download and upload, bytes per second |
| `station_network_metrics_rx` | Per-device download, labelled with `friendly_name` |
| `station_network_metrics_tx` | Per-device upload, same label |
| `connected_stations` | Devices with an IP address |
| `network_metrics_poll_duration` | How long the poll took |

A gin middleware adds `http_requests_duration_seconds` for every route, and the package's Go runtime metrics come for free. The repo's `docker-compose.yaml` runs Prometheus 2.24 and Grafana 7.0, with Prometheus scraping onhub-web every second. The dashboard is in the repo too, at `docs/monitoring/grafana-dashboard.json`.

{{< figure src="/img/onhub-web/grafana.jpg" class="wide" alt="Grafana dashboard covering 20:50 to 00:53 on January 25 into 26, 2021. Panels show network download peaking near 2.3 MB/s with upload far lower, per-device download lines, goroutine count, memory, network metrics polling duration averaging 479 ms with one spike near 5 seconds, 19 connected stations, and the incoming HTTP request rate." caption="Four hours on the evening of January 25, 2021." >}}

This is the view the Google Wifi app never gave me. Download bursts past 2 MB/s while upload stays near zero, and the per-device panel says which machine did it. Polls averaged 479 ms and one took about 5 seconds, the kind of slow poll that gets its own lane in the timeline above. And 19 devices were on the network at once, which was more than I would have guessed.

One choice I'd revisit is using `friendly_name` as the label. Rename a device in the Google app and Prometheus starts a new series, so its history splits in two.

## Shipping to the Pi

`scripts/make_pi.sh` builds the React app and cross-compiles Go with `GOOS=linux GOARCH=arm64`. `deploy_pi.sh` kills the running copy over SSH, copies the new binary with `scp`, and starts it in the background with its output going to `service.log`. The final commit, on February 9, is titled "experiment deployment with nomad". It runs the same binary as a [Nomad](https://www.nomadproject.io/) job with the `raw_exec` driver, which is a lot of scheduler for one process on one machine.

## Looking back

onhub-web is 44 commits between January 19 and February 9, 2021. That's about 1,000 lines of Go and 900 lines of JavaScript. It never did more than watch. There's no way to pause a device or change a setting from it, and I never tried to add one.

The repo hasn't changed since that February and I haven't checked whether Foyer still answers. The part I'd keep is the setup: a small Go binary that asks one API one question every second and hands the answers to tools that are good at time series. The part I'd change is everything about the table.

The code is at [github.com/arkits/onhub-web](https://github.com/arkits/onhub-web).
