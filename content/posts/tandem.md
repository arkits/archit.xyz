+++
title = "Tandem: My Phone on My Mac, in a Weekend"
date = "2026-12-05"
thumbnail = "/img/tandem/messages.png"
author = "Archit"
description = "Building a KDE Connect client for macOS in Rust and GPUI with Claude Code. Inverted TLS, an RCS side door through Google Messages, five tries at a Google sign-in, and a spam filter that hid my friends."
tags = ["tandem", "rust", "gpui", "kde-connect", "macos", "ai-agents", "dev-log"]
+++

All I really wanted was to read and reply to my Android texts from my Mac, something iPhone owners have gotten out of the box for over a decade.

On Android, KDE Connect is the obvious starting point: the phone app is solid, well maintained, and speaks an open local-network protocol. On macOS, though, the options fall short. The official desktop build is a Qt port whose interface feels out of place on a Mac, while the native Swift alternative, Soduto, doesn't support browsing message history. So on Saturday afternoon, December 5, I opened a fresh Claude Code session and typed:

> New project - KDE Connect compatible client. Focus on macOS. There is official QT client but the UI sucks! ... What I want is a highly polish KDE Connect compatible client with focus on macOS. Browse the codebase and understand the protocol. Write an end to end plan and ask me questions.

By Sunday night, [arkits/tandem](https://github.com/arkits/tandem) had 27 commits, roughly 17,000 lines of Rust (plus a small Go helper), automated CI, nightly builds, and a landing page. It handles SMS and MMS, RCS chats through Google Messages, Android-style stacked notification cards with native macOS inline-reply banners, a menu bar popover, clipboard sync, file transfers, media playback controls, remote trackpad input, and remote storage browsing. Best of all, it pairs directly with the stock KDE Connect app from the Play Store, with nothing custom to sideload onto the phone.

{{< image src="/img/tandem/messages.png" alt="Tandem's Messages view in the Liquid Glass style, with a device card showing battery and signal, a conversation list and an open thread, all from the fake phone" position="center" >}}

I didn't write a line of the implementation myself. Everything came out of twelve Claude Code sessions over the weekend, several of them running concurrently inside the same git checkout, which taught me a painful lesson of its own.

## The ground rules

After reading through the upstream KDE Connect repositories, Claude drafted an architecture plan and came back with nine clarifying questions. My answers set the constraints for the rest of the weekend:

- **Zero custom phone software.** It had to work unmodified against the stock KDE Connect and Zorin Connect Android apps, with no protocol extensions.
- **Native macOS look and feel.** Target macOS 14+, adopt a clean Liquid Glass aesthetic, and keep visual themes swappable.
- **Messages and notifications first.** Nail daily texting and notification mirroring before touching secondary plugins.
- **Rust core + GPUI frontend.** Build the protocol daemon in Rust and the desktop interface in [GPUI](https://www.gpui.rs/) atop Longbridge's `gpui-component` library.

Refusing to ship a custom companion app on Android caused plenty of headaches once we hit RCS later in the weekend, and I would still make the exact same call again. The whole appeal of Tandem is installing standard KDE Connect on your phone and having your Mac pair immediately.

Here is how the architecture ended up fitting together once the Google Messages RCS bridge joined the local KDE Connect pipeline:

{{< image src="/img/tandem/architecture.svg" alt="Diagram: the KDE Connect app on the phone talks to tandem-core on the Mac over LAN TLS. Google Messages on the phone talks through Google's servers to tandem-gm, a Go helper that talks to tandem-core over JSON lines on stdio. tandem-core feeds the GPUI app." position="center" >}}

## The protocol has a twist

At first glance, KDE Connect protocol v8 looks refreshingly straightforward: every message is a single newline-delimited JSON object, devices discover each other by broadcasting identity packets over UDP port `1716` (and mDNS/Bonjour), and bulk file payloads open side-channel TLS sockets between ports `1739` and `1764`.

The surprise is in the TLS handshake. Whichever device initiates the TCP connection transmits one plaintext JSON identity line and then immediately flips roles to act as the TLS *server*, while the peer that accepted the TCP socket initiates the TLS `ClientHello` as the TLS *client*. As a one-line comment in `core.rs` puts it: *"Inverted roles: the TCP client is the TLS server."* On top of that role reversal, both peers authenticate with self-signed certificates using trust-on-first-use (accepting any certificate during pairing, then pinning that exact certificate fingerprint forever after). Because `rustls` assumes standard client/server roles and CA chains, Claude had to implement custom certificate verifiers for both directions of the socket.

{{< image src="/img/tandem/handshake.svg" alt="Sequence diagram: the phone opens TCP to the Mac and sends a plain JSON identity packet. Then TLS starts with roles flipped, the Mac sends the ClientHello as TLS client and the phone is the TLS server. Then both exchange full identity and capabilities, then a pair request with a timestamp." position="center" >}}

Once TLS comes up, pairing displays an eight-character verification hash derived from both public keys and a shared timestamp. Watching the exact same eight characters pop up simultaneously on my Pixel and my MacBook was the first moment the project felt real.

Testing against a physical Android phone immediately turned up two protocol subtleties that aren't obvious from reading the spec:

1. **Android tears down active sessions on every UDP broadcast.** Our early daemon broadcast its UDP identity packet on a periodic timer, and every single broadcast caused the Android app to drop its healthy TLS socket and reconnect from scratch. Tandem now stays quiet on UDP unless a paired phone is currently disconnected.
2. **Initial thread sync looks identical to a flood of incoming texts.** Whenever a phone reconnects, KDE Connect dumps the latest message of every conversation thread in one unpaged burst. Treated naively, reconnecting triggers a hundred macOS notification banners at once. Tandem now opens a brief catch-up window on connect where incoming thread updates populate the local SQLite cache silently without firing banners, and waits for that initial burst to settle before auto-selecting the latest conversation.

## Building a fake phone first

Easily the highest-leverage move from the very first session was building `tandem-cli fake-phone`, a standalone simulator that speaks the full KDE Connect protocol over localhost. Passing `--chatty 20` makes it trickle out realistic incoming texts and notifications every 20 seconds, mixing grouped conversation alerts with non-replyable system pings.

That single tool paid off in three ways: it powers deterministic end-to-end integration tests inside `tandem-core`, lets the GPUI desktop app run realistically without a phone nearby, and allowed Claude to render and inspect UI screenshots without ever touching my personal text messages. (Most of the secondary plugins added later in the weekend, such as clipboard sync, file drops, call alerts, media controls, and remote touchpad input, were verified primarily against this loopback harness, which the README notes upfront.)

Every screenshot in this post was captured against `fake-phone`, which explains why all my correspondents appear to be named Maya Patel and Leo Martins. Here is the earliest bootable UI from Saturday evening, right before I asked Claude to swap out the placeholder emoji sidebar for proper macOS iconography:

{{< image src="/img/tandem/first-build.png" alt="The first Tandem build: a sidebar with emoji icons for Messages and Notifications and a Pair button for a device called Fake Pixel" position="center" >}}

## Polishing GPUI on macOS

GPUI feels snappy in release builds and sluggish in unoptimized debug builds, though four lines in `Cargo.toml` solve almost all of the day-to-day lag:

```toml
[profile.dev.package."*"]
opt-level = 2
```

Compiling third-party dependencies with optimizations enabled while leaving Tandem's own crates at debug level kept incremental rebuilds fast and scrolling smooth. On the data side, virtualizing the conversation list and caching contacts and threads locally in SQLite means the window renders your inbox instantaneously on launch rather than staring at a blank pane until the phone answers over Wi-Fi.

Integrating cleanly with macOS notifications also taught me two annoying quirks of running Rust binaries outside Xcode:

- **Inline-reply banners require a real `.app` bundle.** Posting quick notifications via `osascript` attributes every banner to Apple's *Script Editor*, and clicking the banner literally launches Script Editor. Native macOS banners with inline text replies require `UNUserNotificationCenter`, which refuses to run unless the executable lives inside a signed `.app` bundle. To bridge both workflows, `scripts/bundle-macos.sh` packages an ad-hoc signed `Tandem.app`, while bare `cargo run` sessions gracefully fall back to `osascript` alerts during development.
- **Unbundled binaries get a generic terminal icon in the Dock.** Launching via `cargo run` normally leaves a grey `exec` rectangle in the macOS Dock, which we fixed by explicitly pushing the app's PNG icon to `NSApplication` at startup.

For the in-app Notifications tab, I sent Claude a screenshot of my Pixel's notification shade and asked it to match Android's grouping model. Multiple pings from the same person collapse into a single expandable card carrying the sender's avatar and app badge, expanding in place to expose individual messages alongside *Reply*, *Mark as read*, and *Dismiss* actions:

{{< image src="/img/tandem/notifications.png" alt="Android-style notification cards in Tandem: a stacked conversation from Maya Patel expanded with Reply, Mark as read and Dismiss buttons, plus Photos and Calendar notifications" position="center" >}}

Because Tandem stays resident even when you close its main window, day-to-day interaction mostly happens through a compact menu bar popover:

{{< image src="/img/tandem/menu-bar.png" alt="Tandem's menu bar popover with device battery and signal, recent message threads, a calendar notification, and Open Tandem and Notifications buttons" position="center" >}}

## RCS, and why Shizuku doesn't help

Once SMS threads were syncing reliably, I ran into an obvious gap: half of my real conversations on Android use RCS now, and not a single RCS message was showing up in Tandem.

That limitation lives on Android itself. KDE Connect reads Android's system `Telephony` SMS/MMS content provider, whereas Google Messages stores RCS chats inside its own private application sandbox that third-party apps have no permission to query. My first instinct was to ask whether [Shizuku](https://shizuku.rikka.app/) could bridge the gap without full root access, and Claude quickly ruled it out: Shizuku only grants `adb shell` (`uid 2000`) privileges, which still cannot read another app's private `/data/data` directory, and using Shizuku would have violated our "no custom phone app" rule anyway. Rooting the phone would work, and I wasn't going to root my daily phone just to read texts on my laptop.

The clean side door turned out to be [mautrix-gmessages](https://github.com/mautrix/gmessages), whose `libgm` Go library pairs directly with Google Messages using the exact same encrypted device-pairing protocol as `messages.google.com`. Once paired, `libgm` sees everything: SMS, MMS, and RCS, complete with historical threads and outbound sending. Because `libgm` is written in Go under the AGPL while Tandem is Rust under the GPL, Claude kept them cleanly separated across a process boundary: a small standalone Go binary (`tandem-gm`, distributed under its own license) wraps `libgm` and communicates with Tandem as a child process over newline-delimited JSON on `stdin`/`stdout`. When RCS pairing is enabled, Tandem routes message sync and sending through `tandem-gm` while continuing to pull contacts, system notifications, and battery status locally over KDE Connect.

The one trade-off is that Google Messages relays traffic through Google's servers rather than pure LAN Wi-Fi, so the phone needs an internet connection. In exchange, RCS threads sit seamlessly alongside SMS conversations in the exact same inbox with a small `RCS` pill next to the contact name:

{{< image src="/img/tandem/rcs-thread.png" alt="A Tandem conversation marked with an RCS badge next to the contact name, alongside a group chat in the conversation list" position="center" >}}

## Five tries at a Google sign-in

Automating the Google Messages pairing flow felt more like real trenches engineering than anything else that weekend, mostly because every reasonable approach slammed into a security boundary none of us anticipated upfront.

Recent versions of Google Messages removed the old anonymous QR-code pairing flow in favor of Google Account pairing, where signing in displays an emoji on your computer that you tap to confirm on your phone. `libgm` supports account pairing as long as you hand it valid authenticated Google session cookies. Extracting those cookies cleanly on macOS took five attempts in a single afternoon:

{{< image src="/img/tandem/signin.svg" alt="Five sign-in attempts. 1, WebKit window: passkeys don't work. 2, Chrome with a DevTools port: UI froze from a deadlock. 3, reading the user's Chrome cookies: blocked by the macOS sandbox and newer encryption. 4, Chrome with DevTools again: Google says the browser may not be secure. 5, plain Chrome, then reopen the profile headless to read cookies: linked in about 32 seconds." position="center" >}}

Here is how the first four died:

1. **Embedded `WKWebView` inside Tandem.** Google's login screen loaded fine, and immediately hit a brick wall: my Google account authenticates with a hardware passkey, and macOS blocks third-party embedded WebKit views from completing `google.com` passkey assertions.
2. **Dedicated Chrome window launched with `--remote-debugging-port`.** Real Chrome supports passkeys, so Tandem spawned a fresh Chrome profile with the DevTools protocol port open to read out session cookies once login finished. On our first test run, Tandem's entire UI locked up solid on the initial status poll (a subtle Rust deadlock I'll show in a moment).
3. **Reading my existing Chrome profile's SQLite cookie jar.** Because Chrome 136+ blocks remote debugging on the default user profile, Claude tried reading Chrome's on-disk `Cookies` database directly and decrypting entries using the `"Chrome Safe Storage"` secret from macOS Keychain. That hung too: macOS TCC blocked file access (`Sandbox: Tandem deny(1) file-read-data .../Google/Chrome`) unless Tandem was granted Full Disk Access, and modern Chrome builds on macOS use an updated cookie-encryption prefix that standard readers couldn't parse anyway.
4. **Returning to the isolated Chrome + DevTools approach (with the deadlock fixed).** This time the window stayed responsive, only for Google's login server to reject the browser outright with *"This browser or app may not be secure"*, because Google actively detects and blocks sign-ins whenever Chrome is running with `--remote-debugging-port` enabled.
5. **The two-phase launch that actually worked.** Tandem launches a completely stock Chrome window pointed at a fresh temporary profile directory with *no* debugging flags attached (plus `--use-mock-keychain` so macOS never pops a scary Keychain dialog). Tandem watches the filesystem until Google Messages writes cookies into that temporary profile's SQLite file, cleanly quits the visible Chrome window, immediately relaunches the *exact same profile* in headless Chrome *with* DevTools enabled, reads out the decrypted cookies over the local DevTools API, and deletes the throwaway directory.

On my very first end-to-end test of attempt five, passkey sign-in completed, headless Chrome extracted the cookies, the verification emoji popped up, and my RCS threads streamed in, all within 32 seconds. Throughout the earlier attempts, Claude had repeatedly noted in its responses that it couldn't test the live Google authentication server itself, and it was right to keep flagging that caveat.

{{< image src="/img/tandem/rcs-emoji.png" alt="Tandem's RCS settings page asking the user to tap the matching fox emoji in Google Messages on the phone" position="center" >}}

Step five's insight is worth remembering whenever you have to automate hostile OAuth or passkey flows: login pages scrutinize browser automation flags *while you authenticate*, whereas nothing stops a headless browser from opening its own profile directory ten milliseconds after login finishes.

### A sneaky Rust `Mutex` deadlock

The UI freeze from attempt two turned out to be a classic Rust footgun hiding in code that looks completely innocent at first glance:

```rust
let finished = match std::mem::replace(&mut *s.state.lock().unwrap(), State::Closed) {
    State::Running => {
        *s.state.lock().unwrap() = State::Running; // deadlocks here!
        return Poll::Pending;
    }
    State::Closed => Poll::Closed,
    State::Done(c) => Poll::Done(c),
};
```

In Rust, temporary values created inside a `match` scrutinee expression aren't dropped until the *entire `match` block* finishes executing. That means the `MutexGuard` returned by the first `s.state.lock()` is still alive when execution enters the `State::Running` arm and calls `s.state.lock()` a second time on the exact same thread. Because `std::sync::Mutex` is not re-entrant, the UI thread deadlocked against itself on the very first poll. Acquiring the guard once in a `let` binding before the `match` (and inspecting `State::Running` before mutating) fixed it cleanly, backed by a regression test that polls in a tight loop.

## The spam filter that hid my friends

Once my full SMS and RCS history loaded, I realized just how cluttered my Android inbox was with automated junk. I asked Claude for a quick filter toggle: *"write a quick algo, start with just messages from unknown contacts."*

Taking the word *"algo"* literally, Claude analyzed my cached message database and engineered an elaborate multi-signal spam classifier: political blasts, carrier promos, phishing URLs, and homograph Unicode characters added spam weight, while 2FA codes, delivery updates, doctor appointments, and bank alerts subtracted weight, restricted strictly to non-contacts I had never replied to. Tested offline against my message cache, it flagged 410 out of 925 unknown threads while preserving every one-time passcode. It was genuinely thoughtful engineering, and completely not what I wanted.

Worse, when I actually toggled the filter on in the running app, my inbox was *still* full of spam for two separate reasons:

- **Google Messages system banners looked like replies from me.** Every RCS/SMS thread synced through Google Messages begins with an injected status event like *"Texting with (555) 123-4567 (SMS/MMS)"* (status codes `200`–`299`), which `libgm` attributes to `"me"` as the sender. Because the classifier exempted any thread I had ever sent a message in, every single spam thread on my phone got a free pass! Claude hadn't caught this because it tested while my phone was offline against the older KDE Connect SMS cache, which doesn't contain Google Messages status events.
- **I actually wanted "hide all unknown senders", not "hide spammy-looking ones".** Letting bank alerts and promo codes through defeated the whole point of a clean contacts-only view.

I pushed back (in all caps) and asked for a strict unknown-contact filter. Claude ripped out the scoring heuristic, stripped status notices (`200`–`299`) out of the cache at startup, and switched to a pure contact check. I relaunched Tandem and watched almost my entire inbox vanish, including a one-on-one thread with a close friend.

Digging into the live SQLite database exposed one more Google Messages oddity: in 118 out of my 150 conversations, Google Messages includes my *own* phone number up to three extra times in the participant array without flagging those entries as self. As a result, a two-person chat with my friend looked like a four-person group chat (my friend plus three clones of me). Because Tandem only matched threads against macOS/Android contacts when a conversation had *exactly one* other participant, contact resolution never ran on any of those 118 chats, classifying my friends as unknown strangers. The earlier "replied by me" rule had accidentally masked the bug!

Stripping any participant entry matching the owner's phone number and deduplicating the remainder finally settled everything. Before handing the build back to me this time, Claude ran the filter directly against my real live database: 13 threads belonging to actual contacts stayed visible, and 137 junk threads disappeared. Two rounds of unit tests passing on synthetic fixtures hadn't caught what ten seconds against real data made obvious.

## Twelve sessions, one git checkout

To move fast on Sunday, I ran up to five Claude Code terminals concurrently inside the exact same `~/Dev/tandem` working tree (one building out remaining KDE Connect plugins, one iterating on the spam filter, one writing documentation, one fixing GitHub Actions CI, and one running a security audit), all sharing a single 9 GB `target/` directory. Predictably, chaos ensued:

- The spam-filter session ran `cargo fmt --all`, rewriting files out from under the plugins session mid-edit.
- Another agent ran `git commit -a`, vacuuming a sibling session's half-written structs into an unrelated commit about log formatting.
- At one point, an agent accidentally bundled the sidebar-sections refactor and the spam-filter changes into a single commit and immediately ran `git reset` to undo it, causing the spam agent to wake up, discover `sections.rs` missing from disk, and painstakingly reconstruct two clean commits by hand.
- `cargo clean` (which my global `CLAUDE.md` tells agents to run after finishing Rust tasks) kept colliding with active builds in other terminals or wiping out `target/debug/Tandem.app` while I was actively using it.

To their credit, the agents noticed the collisions immediately and documented the untangling in their turn summaries. Near the end of the day, one session smartly created an isolated `git worktree` for its patch, verified the build there, merged cleanly, and deleted its temporary 4.8 GB `target/` directory afterward. Next weekend, every parallel agent starts in its own `git worktree` from minute one.

## Why the security review paid off

On Sunday afternoon I spun up a dedicated review session with instructions to audit the entire codebase for security bugs and fix whatever it uncovered. Most findings were routine hardening, except for two genuine vulnerabilities:

- **Unauthenticated LAN payload racing.** In KDE Connect, bulk transfers (shared files, MMS attachments, album art, notification icons) open an ephemeral TLS listener port announced in a JSON packet. Tandem's early listener accepted and served the payload to whichever TCP peer connected to that port first, without verifying that the peer's certificate belonged to the paired phone. Anyone sharing coffee-shop or home Wi-Fi who raced the phone to that port could have intercepted the attachment. Both upload listeners and download clients now strictly pin the paired device's certificate before transferring a byte.
- **`sshfs` argument injection via SFTP mounts.** Tandem's remote filesystem browser mounts the phone over SFTP by passing connection parameters sent by the phone (IP, port, username, path) to `sshfs`. Passing an unvalidated username like `-oProxyCommand=...` straight onto the `sshfs` command line would have let a malicious peer execute arbitrary shell commands on the Mac. Every field is now strictly validated and separated before invoking `sshfs`.

The same audit also squashed two subtle race conditions: concurrent incoming files with identical filenames clobbering one another on disk, and stale pairing timers from an aborted handshake prematurely canceling a fresh pairing attempt.

## Iterating on the app icon

I spent an almost embarrassing fraction of the weekend obsessing over Tandem's macOS Dock icon. Rather than using raster image generators blindly, Claude authored each icon candidate programmatically in Python as crisp vector SVG, rendered it through headless Chrome, and composited contact sheets showing full-size artwork right above 64px, 32px, and 16px thumbnails so I could judge how each design held up in Finder lists and the menu bar.

Round one produced five safe, Apple-ish utility icons, none of which excited me:

{{< image src="/img/tandem/icons-round1.jpg" alt="Round one: five app icons named continuity, bubbles, linked, object and monogram, each shown large and at smaller sizes" position="center" >}}

I asked Claude to push much further into abstract geometry:

{{< image src="/img/tandem/icons-round2.jpg" alt="Round two: five abstract icons named orbit, mercury, interference, helix and lens" position="center" >}}

From round two I liked *mercury* (and asked for a blobbier liquid-metal variant) as well as *interference*, though the thumbnail strip at the bottom immediately exposed how badly *interference*'s thin concentric rings turned into grey mush at 16 pixels:

{{< image src="/img/tandem/icons-mercury.jpg" alt="A blobbier mercury icon next to a bolder interference icon, with small sizes along the bottom" position="center" >}}

Still not completely sold, I asked for ten fresh concepts built around glass, refraction, caustics, and layered light:

{{< image src="/img/tandem/icons-round3.jpg" alt="Round three: ten glass-themed icons named prism, stack, caustics, orb, overlap, dichroic, mirror, rods, fresnel and veil" position="center" >}}

Candidate #1 (*prism*) won right away. After one final polish pass (a single beam of white light entering a rounded dark-glass squircle from the upper left, bending cleanly inside the prism, and fanning out into a crisp spectrum), Tandem had its icon:

{{< image src="/img/tandem/icon.png" alt="Tandem's final app icon: a rounded glass prism splitting a beam of white light into a spectrum" position="center" width="256" >}}

## What I'd tell myself on Saturday morning

- **Commit early to the constraints that actually matter to users.** Refusing to put a custom app on the phone ruled out root and Shizuku shortcuts, forcing us onto the Google Messages pairing bridge, which turned out to be a cleaner user experience anyway.
- **Build the loopback device simulator on hour one.** Nearly every UI iteration and protocol regression test leaned on `tandem-cli fake-phone`.
- **Validate against messy real-world data before declaring victory.** Neither of the Google Messages spam-filter bugs existed in synthetic fixtures or offline SMS caches.
- **Believe the agent when it tells you a path is untested.** Claude warned me four times in a row that it couldn't verify live Google passkey sign-in on its own, and four times in a row the live server threw a curveball.
- **Give every concurrent agent its own `git worktree`.** Sharing a working tree across five terminals works right up until `cargo fmt` or `git commit -a` fires.
- **Say "filter" when you mean "filter".** Asking an LLM for *"a quick algo"* gets you an earnest weighted heuristic classifier when all you wanted was `if !is_contact { hide() }`.

Tandem is still early alpha: SMS, RCS, stacked notifications, pairing, and battery/signal telemetry run on my Mac every day, while the remaining KDE Connect plugins are primarily exercised by loopback tests for now. Nightly macOS builds are up on the [GitHub releases page](https://github.com/arkits/tandem/releases), the project page is at [arkits.github.io/tandem](https://arkits.github.io/tandem/), and Linux and Windows builds are next on the list.
