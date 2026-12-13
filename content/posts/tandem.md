+++
title = "Tandem: My Phone on My Mac, in a Weekend"
date = "2026-12-05"
thumbnail = "/img/tandem/messages.png"
author = "Archit"
description = "Building a KDE Connect client for macOS in Rust and GPUI with Claude Code. Inverted TLS, an RCS side door through Google Messages, five tries at a Google sign-in, and a spam filter that hid my friends."
tags = ["tandem", "rust", "gpui", "kde-connect", "macos", "ai-agents", "dev-log"]
+++

I wanted to read and answer my Android texts from my Mac. That's it. iPhone people get this for free and have for a decade.

KDE Connect is the obvious answer. It has a good Android app and an open protocol. The desktop side is a Qt app whose UI I don't enjoy, and the Swift Mac client, Soduto, can't browse messages. So on Saturday afternoon, December 5, I opened a fresh Claude Code session and typed:

> New project - KDE Connect compatible client. Focus on macOS. There is official QT client but the UI sucks! ... What I want is a highly polish KDE Connect compatible client with focus on macOS. Browse the codebase and understand the protocol. Write an end to end plan and ask me questions.

By Sunday night [arkits/tandem](https://github.com/arkits/tandem) had 27 commits, about 17,000 lines of Rust and a little Go, CI, nightlies and a landing page. It does SMS and MMS, RCS through Google Messages, Android-style notification cards with native macOS banners and inline reply, a menu bar extra, clipboard sync, file sharing, media control, the phone as a touchpad, and browsing the phone's storage. It works against the stock KDE Connect Android app. Nothing to install on the phone.

{{< image src="/img/tandem/messages.png" alt="Tandem's Messages view in the Liquid Glass style, with a device card showing battery and signal, a conversation list and an open thread, all from the fake phone" position="center" >}}

I wrote none of the code. It took twelve Claude Code sessions, a few of them running at once on the same checkout, which turned out to be its own lesson.

## The ground rules

Claude read the KDE Connect sources, wrote a plan, and came back with nine questions. My answers set the shape of everything after:

- Work with the stock KDE Connect and Zorin Connect phone apps. No protocol changes, and no new phone app.
- macOS 14 and up. Look like a Mac app, with Liquid Glass, but keep styles swappable.
- Messages and notifications first. Everything else later.
- Rust core, UI in [GPUI](https://www.gpui.rs/) with Longbridge's gpui-component.

The "no phone app" rule cost a lot later. I'd make it again. The whole point is that you install KDE Connect from the Play Store and Tandem just works.

Here's how the pieces ended up fitting together. The RCS half on the bottom row came later.

{{< image src="/img/tandem/architecture.svg" alt="Diagram: the KDE Connect app on the phone talks to tandem-core on the Mac over LAN TLS. Google Messages on the phone talks through Google's servers to tandem-gm, a Go helper that talks to tandem-core over JSON lines on stdio. tandem-core feeds the GPUI app." position="center" >}}

## The protocol has a twist

KDE Connect v8 is simple on paper. Each packet is one line of JSON. Devices broadcast an identity packet over UDP on port 1716 and over Bonjour. Files travel on a separate TLS connection on a port between 1739 and 1764.

The odd part is the handshake. The device that opens the TCP connection sends a plain-text identity packet, then becomes the TLS *server*. The device that accepted the TCP connection becomes the TLS client. The comment in `core.rs` is one line: "Inverted roles: the TCP client is the TLS server." Both sides use self-signed certificates. Before pairing any certificate is accepted, and after pairing only the pinned one is. rustls doesn't do any of that out of the box, so Tandem has custom verifiers for both directions.

{{< image src="/img/tandem/handshake.svg" alt="Sequence diagram: the phone opens TCP to the Mac and sends a plain JSON identity packet. Then TLS starts with roles flipped, the Mac sends the ClientHello as TLS client and the phone is the TLS server. Then both exchange full identity and capabilities, then a pair request with a timestamp." position="center" >}}

Pairing shows an 8-character code on both screens, computed from both public keys and a timestamp. Seeing the same code on my Mac and my phone was the moment I believed this would work.

Two bugs from the first real-phone session are worth knowing if you ever write a KDE Connect client:

1. **Android redials on every broadcast.** Tandem rebroadcast its identity on a timer, and the phone tore down and rebuilt the connection each time. Now it only rebroadcasts when a paired device is missing.
2. **Reconnect sync looks like new mail.** Android sends the newest message of every thread on connect, all at once, with no paging. Treated naively, that's a hundred notification banners. Tandem now has a catch-up window after connecting where incoming messages update the cache but don't post banners. The app also waits for that initial sync to go quiet before it auto-opens the newest thread.

## A fake phone

The best decision in the first session was `tandem-cli fake-phone`. It's a full fake KDE Connect device that speaks the real protocol over loopback. `--chatty 20` makes it send a message every 20 seconds, along with notifications, some grouped and some without reply support.

I ended up using it for three things. It's the backbone of the end-to-end tests in `tandem-core`. It lets the GPUI app run with no phone at all. And it let Claude take screenshots of UI changes without touching my real messages. Later features, like clipboard, file transfer, calls, media and remote input, are mostly covered by these loopback tests and haven't had much real-phone time yet. The README says so.

Every screenshot in this post comes from the fake phone, which is why everyone is named Maya Patel or Leo Martins. Here's the very first build that ran, before I asked for macOS-style icons instead of emoji:

{{< image src="/img/tandem/first-build.png" alt="The first Tandem build: a sidebar with emoji icons for Messages and Notifications and a Pair button for a device called Fake Pixel" position="center" >}}

## GPUI, briefly

GPUI is fast in release builds and painfully slow in debug builds. One block in `Cargo.toml` fixes most of that:

```toml
[profile.dev.package."*"]
opt-level = 2
```

Dependencies compile optimized and your own crates stay debuggable. The conversation list is also virtualized and recomputed lazily, and SQLite caches messages and contacts so launch shows everything immediately instead of waiting for the phone.

Two macOS facts I learned the annoying way. Notifications posted with `osascript` are credited to Script Editor, so clicking one opens Script Editor. Real banners with inline reply need `UNUserNotificationCenter`, which needs an actual `.app` bundle. So `scripts/bundle-macos.sh` builds an ad-hoc signed `Tandem.app`, and `cargo run` falls back to the Script Editor banners. Also, a bare `cargo run` binary has no bundle, so the Dock shows a generic exec icon. That got fixed this week by setting the Dock icon at runtime from the PNG.

I also sent Claude a screenshot of my phone's notification shade and asked for cards that look like that. Conversations stack per sender with an avatar and app badge, and expand to show every message with Reply, Mark as read and Dismiss:

{{< image src="/img/tandem/notifications.png" alt="Android-style notification cards in Tandem: a stacked conversation from Maya Patel expanded with Reply, Mark as read and Dismiss buttons, plus Photos and Calendar notifications" position="center" >}}

Tandem keeps running with no windows open, so most of the time I only see the menu bar popover:

{{< image src="/img/tandem/menu-bar.png" alt="Tandem's menu bar popover with device battery and signal, recent message threads, a calendar notification, and Open Tandem and Notifications buttons" position="center" >}}

## RCS, and why Shizuku doesn't help

Then I asked the obvious question: what about RCS? A lot of my chats are RCS now, and none of them showed up.

KDE Connect's Android app reads the phone's SMS/MMS database. Google Messages keeps RCS in its own private database, and Android won't give that to any other app. I asked about Shizuku next, and the answer was a clear no. Shizuku gives you `adb shell` privileges, and the shell user can't read another app's private data either. It would also need our own app on the phone. Root would work. I'm not rooting my phone for this.

The way in was [mautrix-gmessages](https://github.com/mautrix/gmessages). Its `libgm` library pairs with Google Messages the same way messages.google.com does, and sees everything: SMS, MMS, RCS, full history, sending. It's Go and AGPL. Tandem is Rust and GPL. So Claude wrote `tandem-gm`, a small Go program that wraps libgm and talks to Tandem in JSON lines over stdin and stdout. Tandem spawns it as a child process. It ships as a separate program with its own license. Once linked, conversations and sending for that phone go through Google Messages, while contacts, notifications and battery still come over KDE Connect.

It relays through Google's servers and the phone has to be online. That's fine for me. RCS threads get a small badge and sit in the same list as SMS:

{{< image src="/img/tandem/rcs-thread.png" alt="A Tandem conversation marked with an RCS badge next to the contact name, alongside a group chat in the conversation list" position="center" >}}

## Five tries at a Google sign-in

This was the part of the weekend that felt most like real engineering, because every fix hit a wall none of us knew about in advance.

My phone's Google Messages no longer offers the QR scanner. Newer builds pair with computers through your Google account and an emoji you tap on the phone. libgm supports this if you give it Google cookies. Getting those cookies took five commits in one afternoon.

{{< image src="/img/tandem/signin.svg" alt="Five sign-in attempts. 1, WebKit window: passkeys don't work. 2, Chrome with a DevTools port: UI froze from a deadlock. 3, reading the user's Chrome cookies: blocked by the macOS sandbox and newer encryption. 4, Chrome with DevTools again: Google says the browser may not be secure. 5, plain Chrome, then reopen the profile headless to read cookies: linked in about 32 seconds." position="center" >}}

In more detail:

1. **A WebKit window inside Tandem.** Google's sign-in page loaded fine. My Google account uses a passkey, and WebKit windows in third-party apps can't use google.com passkeys. Dead.
2. **Chrome with a temporary profile and a DevTools port.** Passkeys work in real Chrome. Tandem launched it with `--remote-debugging-port` and planned to read cookies over DevTools once sign-in landed on messages.google.com. While testing this, the UI froze on the first poll. More on that below.
3. **Reuse my existing Chrome login.** Chrome 136+ refuses DevTools on the default profile, so the idea was to read Chrome's cookie database directly and decrypt it with the "Chrome Safe Storage" key from the keychain. It hung forever. The system log showed `Sandbox: Tandem deny(1) file-read-data .../Google/Chrome`. macOS won't let another app read Chrome's folder without Full Disk Access. Even with it, the Chrome on my Mac encrypts cookies with a newer scheme the code couldn't read.
4. **Fall back to the DevTools window from step 2.** Google rejected it: "This browser or app may not be secure." Google refuses sign-in in a Chrome started with a remote debugging port.
5. **What worked.** Launch a plain Chrome window with a throwaway profile and no DevTools. Watch that profile's cookie database file until the Google Messages cookies show up. Quit Chrome. Relaunch the same profile *headless*, with DevTools, and ask it for the now-decrypted cookies. Add `--use-mock-keychain` so there's no keychain prompt. Delete the profile.

The log from the first real attempt: sign-in done after about 32 seconds, cookies read, emoji tapped, RCS chats in the list. Every step before that had come with Claude saying it hadn't been able to test the Google side, and it was right to keep saying it.

{{< image src="/img/tandem/rcs-emoji.png" alt="Tandem's RCS settings page asking the user to tap the matching fox emoji in Google Messages on the phone" position="center" >}}

The trick in step 5 is the useful bit. Google checks the browser *while you sign in*. Nobody checks a headless browser reading back its own profile afterwards.

### The freeze

The freeze in step 2 was a Rust bug worth showing, because it looks correct:

```rust
let finished = match std::mem::replace(&mut *s.state.lock().unwrap(), State::Closed) {
    State::Running => {
        *s.state.lock().unwrap() = State::Running; // locks again
        return Poll::Pending;
    }
    State::Closed => Poll::Closed,
    State::Done(c) => Poll::Done(c),
};
```

The `MutexGuard` from the first `lock()` is a temporary in the `match` scrutinee, and temporaries in a scrutinee live until the end of the whole `match`. So the second `lock()` inside the arm waits on a guard that its own thread is holding. `std::sync::Mutex` isn't reentrant, so the UI thread hangs on the first poll. The fix takes the lock once, in a block, and checks `Running` before replacing anything. There's a regression test that polls in a loop.

## The spam filter that hid my friends

My message list was mostly spam. I asked for a toggle to hide it and said "write a quick algo, start with just messages from unknown contacts."

Claude went through my actual message cache and built a scoring heuristic. Political texts, polls, promos, phishing, lookalike Unicode characters and shady links scored as spam. One-time codes, deliveries, appointments and card alerts scored against. It only looked at senders not in my contacts who I'd never replied to. On my data it flagged 410 of 925 unknown threads and kept the bank codes. It was clever, and it was not what I asked for.

I opened the app and still saw spam. Two separate bugs:

- **Google Messages system notices count as "sent by me".** Every Google Messages thread starts with a notice like "Texting with (555) 123-4567 (SMS/MMS)". libgm reports these, status codes 200 to 299, with "me" as the sender. So every thread looked like I'd replied, and the filter skipped all of them. Claude had tested with the phone offline, which meant the app was reading the KDE Connect copy of my messages, which has no such notices.
- **I'd asked for "hide unknown contacts", not "hide spammy-looking unknown contacts".** The heuristic deliberately let codes and bank alerts through.

I said so, in capitals. Claude deleted the heuristic, made the rule strict, and stripped the old notices from the cache on startup. I opened the app again and it had hidden almost everything, including a close friend's chat.

The cause was another Google Messages quirk. It lists my own number as extra participants in most chats, without marking them as me. A one-on-one chat with my friend looked like a four-person group, my friend plus three copies of me. Tandem only looks up a contact name when a chat has exactly one other person, so the lookup never ran and the chat counted as unknown. 118 of my 150 threads were like this. The old heuristic had been hiding the bug, because those threads had replies from "me".

The fix was to drop any participant whose number matches mine and remove duplicates. This time Claude ran the new rule over my real cached threads before handing it back. 13 threads stayed visible, all people and companies in my contacts, and 137 were hidden. That last step should have been the first step. Two rounds of "tests pass" on made-up data meant nothing against one look at the real database.

## Twelve sessions, one checkout

I ran several Claude Code sessions in parallel on `~/Dev/tandem`: one implementing the rest of the KDE Connect plugins, one on the spam filter, one on the README, one fixing CI, one doing a code review. Same working tree, same 9 GB `target/` directory. Some of what went wrong:

- The spam session ran `cargo fmt --all` and reformatted files the plugins session was halfway through editing.
- A session committed with `git commit -a`, which swept another session's unfinished edits into a commit about log formatting.
- At one point something committed the sections work together with the spam changes and then undid that commit. The spam session found `sections.rs` gone and had to rebuild the split into two commits by hand.
- `cargo clean`, which my global instructions say to run after every Rust task, kept getting deferred because another session was building in the same `target/`, or because the app I was running lived inside `target/debug/Tandem.app`.

To their credit, the agents noticed all of this and said so in their summaries, sometimes in more detail than I wanted. One used a separate git worktree to build its fix in isolation, then deleted the worktree and its 4.8 GB `target/`. That's the right default. Next time every parallel session gets its own worktree from the start.

## The security review was worth it

On Sunday afternoon I asked one session to review the codebase and fix everything it found. Most of it was routine. Two findings weren't:

- **Payload listeners served whoever connected first.** Files, notification icons, album art and MMS attachments go over a separate TLS port. Tandem opened the port and served the first peer to connect, paired or not. Anyone on the Wi-Fi who raced the phone could grab the payload. Now downloads check the server certificate and listeners drop connections from anyone but the paired device.
- **sshfs option injection.** Browsing the phone's files uses SFTP details the phone sends: IP, port, user, path. Those went into an `sshfs` command line. A user name like `-oProxyCommand=...` would have been read as an ssh option and run a command on the Mac. The details are now validated before they reach sshfs.

It also caught two races. Two incoming files with the same name could overwrite each other, and a leftover timeout from an earlier pairing attempt could cancel a newer one.

## The icon

I spent an embarrassing share of the weekend on the icon. Claude wrote each candidate as SVG from a Python script, rendered it to PNG with headless Chrome, and put them on a contact sheet with small sizes along the bottom, so I could see how each one holds up in the Dock and in Finder lists.

Round one was five careful, Apple-flavored icons. I didn't like any of them.

{{< image src="/img/tandem/icons-round1.jpg" alt="Round one: five app icons named continuity, bubbles, linked, object and monogram, each shown large and at smaller sizes" position="center" >}}

I asked for wilder and more abstract.

{{< image src="/img/tandem/icons-round2.jpg" alt="Round two: five abstract icons named orbit, mercury, interference, helix and lens" position="center" >}}

I liked mercury and asked for it blobbier. I liked interference too, but at small sizes the rings turned to mush, which the bottom strip of the sheet makes obvious.

{{< image src="/img/tandem/icons-mercury.jpg" alt="A blobbier mercury icon next to a bolder interference icon, with small sizes along the bottom" position="center" >}}

I still wasn't sold, and asked for ten new ones about glass, reflection, refraction, light and layers.

{{< image src="/img/tandem/icons-round3.jpg" alt="Round three: ten glass-themed icons named prism, stack, caustics, orb, overlap, dichroic, mirror, rods, fresnel and veil" position="center" >}}

Number one was the prism. After a polish pass, a beam of light comes in from the upper left, bends at the glass, and fans out into a spectrum. That's the icon.

{{< image src="/img/tandem/icon.png" alt="Tandem's final app icon: a rounded glass prism splitting a beam of white light into a spectrum" position="center" width="256" >}}

## What I'd tell myself on Saturday

- **Write down the constraints that hurt.** "No phone app" closed off Shizuku and root, and pushed us to the Google Messages route, which is better anyway.
- **Build the fake device first.** Every UI change and most protocol tests ran against it.
- **Make it run on my real data before I look at it.** The spam bugs only existed with the phone online and Google Messages linked.
- **When the agent says it couldn't test something, believe it.** It said that about the Google sign-in four times, and it was right four times.
- **One worktree per agent.** Shared checkouts work until two agents touch the same file.
- **Ask for what I mean.** "A quick algo" got an algorithm. I wanted a filter.

Tandem is early alpha. Messages, notifications, pairing, battery and signal work on my phone every day. The rest works in loopback tests. There are nightlies on the [releases page](https://github.com/arkits/tandem/releases), and the landing page is at [arkits.github.io/tandem](https://arkits.github.io/tandem/). Linux and Windows are on the plan after that.
