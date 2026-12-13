+++
title = "moonlight-rs: a game-streaming client and host in one week of Rust"
date = "2026-11-30"
thumbnail = "/img/moonlight-rs/client-hosts.jpg"
author = "Archit"
description = "Notes from rebuilding the Moonlight client, a Sunshine-compatible host and a WebRTC browser client in Rust, mostly by directing Claude Code."
tags = ["moonlight-rs", "rust", "game-streaming", "gpui", "webrtc", "ai-agents", "dev-log"]
+++

On November 30, a little after 7pm, I opened Claude Code in an empty repo and typed this:

> I want you to build a high performance Rust based client for moonlight game streaming.
>
> Research the QT client https://github.com/moonlight-stream/moonlight-qt
>
> Use gpui / gpuikit for the UI
>
> Eventually I want to expand the scope to serving the host server also, but thats later on

"Later on" turned out to be about three hours. The first commit landed at 8:14pm with pairing, discovery, and the streaming engine, and the host server was committed at 10:44pm. That one session kept going until almost 2am and also produced reference frame invalidation, an FFmpeg decoder for Windows and Linux, GPU video surfaces on Windows and Linux, HDR10 and a direct NVENC encoder.

Six days later, [arkits/moonlight-rs](https://github.com/arkits/moonlight-rs) has 82 commits, 15 merged PRs and about 28,000 lines of Rust. It contains:

- **`moonlight`**, a desktop client built on [gpui](https://gpui.rs). It streams from Sunshine, GeForce Experience, or its own host, with hardware decoding and zero-copy rendering.
- **`moonlight-host`**, a Sunshine-compatible host. moonlight-qt and the phone apps can connect to it, and so can any web browser over WebRTC.

{{< figure src="/img/moonlight-rs/client-hosts.jpg" class="wide" alt="The moonlight-rs client listing a host ready to pair and an offline host it can wake" caption="The client's computers screen. Each host gets one card and one next action: pair, open, resume or wake." >}}

I wrote almost none of the code. Claude Code did. Of the 61 non-merge commits, 56 carry an Opus 5.5 trailer and the 5 from the benchmark work carry Fable 5.2. My part was the prompts, the screenshots of what looked wrong, and deciding what to work on next. This post covers the techniques that I think are worth stealing, and what went wrong.

## Why not wrap moonlight-common-c

Every existing Moonlight client sits on top of `moonlight-common-c`, the C library that handles everything after the app launches: encrypted RTSP, the ENet control channel, RTP video with Reed-Solomon FEC, audio and input. The obvious move is to bind it and write a nice UI.

I didn't, because I already knew I wanted the host too. Sunshine speaks the same protocol from the other side, so if the client is in Rust, the host can share every packet format, every cipher and every FEC routine with it. The workspace splits that way:

- `moonlight-common` holds sans-IO pieces: identity, certificates, XML models, and pairing state machines for both sides.
- `moonlight-stream` is a from-scratch port of moonlight-common-c.
- The client and host crates are mostly I/O and platform glue around those.

{{< figure src="/img/moonlight-rs/architecture.svg" class="wide" alt="Diagram: the moonlight client and moonlight-host both build on one shared protocol crate" caption="Both apps sit on the same protocol code. The client can stream from Sunshine, and the host can serve moonlight-qt." >}}

The pairing state machines are the part I like best. Both the client and the server side are plain structs that take bytes and return bytes, with no sockets. So the test suite pairs our client against our server in memory, wrong-PIN case included, before either one has seen a network. Sharing the code also caught bugs from both ends. When the host had to build packets that moonlight-qt would accept, any mismatch turned up as a bug in the client too.

## Interop bugs you only find by reading the other side

Matching a protocol from one implementation's source isn't enough. Three bugs in the first week only went away when the agent went and read Sunshine.

**Audio FEC uses a different matrix.** Video FEC in Sunshine comes from nanors, a Cauchy Reed-Solomon over GF(2^8). The first audio implementation used the same Cauchy rows, and recovered packets came out as garbage. Audio uses a fixed 4+2 parity matrix inherited from GFE and OpenFEC: `77 40 38 0e / c7 a7 0d 6c`. moonlight-common-c hardcodes those eight bytes instead of deriving them, which is easy to miss when you port the video path first. The fix added a test that tries every possible two-packet loss and checks that all of them recover.

**Big keyframes were dropped.** A frame can span up to four FEC blocks. Each block restarts with a start-of-frame marker, and its stream index skips over the previous block's parity packets. Our depacketizer checked sequence continuity across the whole frame, so any 4K IDR big enough to need a second block failed the check and was thrown away. The fix only checks continuity within a block.

**Pairing returned HTTP 409.** My first test against my gaming PC failed with "A pairing session with this uniqueid already exists". Sunshine keeps a pending pair request alive for five minutes waiting for the PIN, and `/unpair` doesn't cancel it. Nothing in the protocol does. Our Cancel button sent `/unpair` and threw the request away, so every retry collided with the last one. The client now remembers the in-flight attempt for each host and shows the same PIN again when you click the host. It took one screenshot of my log to get there.

## A benchmark loop that shares one clock

The most useful prompt of the week was:

> build a local benchmark loop to test performance improvements. perhaps run client and server on same machine and pipe a test stream and collect metrics. establish a baseline and then iterate on improvements using the benchmark

The result is `moonlight-bench`, which runs the host and the client in one process. That sounds like a shortcut, but it's the trick. Host and client read the same clock, so capture-to-decoder latency is a subtraction instead of a guess. RTP timestamps count from a shared start instant, and per-thread CPU comes straight from mach `thread_info`. There's also a set of micro-benchmarks for the transport. `scripts/bench.sh` saves labelled runs so you can diff a branch against its baseline.

The baseline was embarrassing. Computing FEC parity cost the host 4.3 ms per 4K60 frame and 49 ms for a 1 MB keyframe, because the Reed-Solomon multiply was a scalar table lookup per byte. The fix splits the multiply into two 16-entry nibble tables, so one shuffle instruction does 16 lookups: `vqtbl1q_u8` on NEON and `pshufb` on SSSE3 and AVX2. The packetizer also started writing packets and parity into one buffer.

{{< figure src="/img/moonlight-rs/fec-speedup.svg" class="wide" alt="Bar chart: packetize plus FEC went from 4.3 ms to 0.10 ms per 4K60 frame, and from 49 ms to 0.84 ms per 1 MB keyframe" caption="The same Reed-Solomon math, one shuffle instruction per 16 bytes instead of one table lookup per byte." >}}

| on an M3 Pro | before | after |
|---|---|---|
| Packetize + FEC, 4K60 frame at 80 Mbps | 4.3 ms | 0.10 ms |
| Packetize + FEC, 1 MB keyframe | 49 ms | 0.84 ms |
| Client reassembly, 4K60 frame at 5% loss | 0.87 ms | 0.038 ms |
| 4K60 loopback: frame rate, capture to decoder | 34 fps, 29.5 ms | 60 fps, 17.9 ms |
| 1080p120 loopback: frame rate, capture to decoder | 104 fps, 9.0 ms | 119 fps, 7.5 ms |

The 4K60 row didn't come from FEC alone. The loop showed encode running at 19% CPU while taking 26 ms a frame, which meant the time was hardware latency, not work. VideoToolbox's low-latency mode can't hold 4K60 on that chip. Standard mode can, so the host now drops to standard mode when it falls behind.

{{< figure src="/img/moonlight-rs/frame-budget.svg" class="wide" alt="Bar: of a 17.4 ms frame, about 14 ms is hardware encode, 2.3 ms is decode, and about 1.1 ms is everything else" caption="After the fixes, the code we control is a thin orange sliver. The rest belongs to the video hardware." >}}

The loop was just as good at proving things that don't help. These all made no difference to VideoToolbox, and I'd have spent days on each of them:

- Submitting frames without waiting for the last one. The encoder doesn't overlap them.
- Every encoder property I tried: real-time, speed, power and pixel range.
- Bitrate. 1440p takes 14 ms at 80 Mbps, at 20, and under 1.
- Raising `ExpectedFrameRate` above the real rate.

One thing did change it, and it's backwards: the same resolution encodes faster at a higher frame rate. 1080p takes 9 ms at 60 fps and 6 ms at 120. All of this is written up in ARCHITECTURE.md so nobody has to try it again.

The benchmark found one more boring fix. The host's control thread serviced ENet on a 1 ms sleep, so every input event waited for the next tick. Blocking on the socket instead took median client-to-host input latency from 1.2 ms to 0.3 ms and halved that thread's CPU.

After all this, packetizing and reassembly cost about 1% of a core on the host at 4K120 and 150 Mbps. The UDP syscalls cost more than that, so on Linux the host now sends each run of 32 packets as one `sendmsg` with `UDP_SEGMENT` and lets the kernel split it. The client reads with `recvmmsg`. On loopback that cut send cost from 0.48 to 0.11 µs a packet.

## Losing a packet shouldn't cost a keyframe

When a video packet is lost and FEC can't recover it, the simple answer is to ask the host for an IDR, a full keyframe. On a stream running at 80 Mbps that's a huge frame arriving at exactly the moment the network is struggling. Reference frame invalidation, RFI, does better. The client reports which frames were lost, and the host encodes the next frame so it only references frames from before the loss. You pay for a small P-frame instead of a keyframe.

Every encoder exposes this differently, which is where most of the host work went:

- **NVENC** has `NvEncInvalidateRefFrames`, so the host drives NVENC directly instead of through FFmpeg.
- **x264** has `x264_encoder_invalidate_reference`, but FFmpeg's wrapper gives no way to call it. The host binds libx264 directly whenever FFmpeg would have picked it, using FFmpeg's own zerolatency tuning.
- **AMF, Quick Sync and VideoToolbox** only offer long-term reference slots. A small shared planner in `video/ltr.rs` marks a frame into a slot four times a second. On a loss starting at frame N it drops every slot holding frame N or later and predicts the next frame from the newest slot left. If no slot is left, it sends a keyframe.

{{< figure src="/img/moonlight-rs/ltr-recovery.svg" class="wide" alt="Diagram: frame 10 is lost, frames 11 to 13 depend on it, and frame 14 is encoded from long-term reference frame 8" caption="The long-term reference planner. Frame 14 skips over the damage and predicts from frame 8." >}}

The x264 test is the kind I want every agent to write. It encodes a clip, drops frames, decodes the rest with FFmpeg and compares against the source. With invalidation, the worst 16x16 block stays within 0.16 of the source. Without it, the same loss is off by up to 137. At 20% simulated loss on loopback the host got 178 RFI requests and zero IDR requests.

## A browser client, because GameStream can't run in one

I asked whether a browser could connect to the host. It can't speak GameStream. Browsers have no raw UDP sockets and no TLS client certificates, and the protocol needs both. So the host grew a second front door. It serves an HTTPS page on port 47990 and streams to it over WebRTC on 47992, using [str0m](https://github.com/algesten/str0m), a sans-IO WebRTC library that fits the rest of the codebase.

The browser path reuses the same capture, encoders and audio as GameStream. Input comes back on two data channels. Keys, buttons and scroll go on a reliable channel, and pointer motion and controller state go on an unreliable one, where a late sample is worse than a lost one. The encoder bitrate follows str0m's send-side bandwidth estimate, with the user's setting as the ceiling. The page needs a secure context for the Gamepad API, so it uses the host's self-signed cert and an access code that the host app shows on screen.

{{< figure src="/img/moonlight-rs/host-app.jpg" class="wide" alt="The moonlight-rs host desktop app showing its address, detected encoders and the browser client's access code" caption="The host app. The browser address and access code are under Play in a browser." >}}

## What went wrong

**The agent and I share a computer.** Twice in this project the agent did something on my machine that made me jump. Testing why the Settings page wouldn't scroll, it posted synthetic scroll events, which took over my real cursor while I was using it. Testing the browser client, it ran the host with `--audio tone` in headless Chrome, and a 440 Hz sine wave came out of my speakers with no warning. My message at that point was "HOLY FUCK YOU PLAYED SOMETHING. THAT SCARED ME". Both times it stopped, apologised and saved a memory: never post input events, and use `--audio silence` and `--mute-audio` in tests. Then it found a better way. To debug the scroll bug it added an env var that opens Settings already scrolled to the bottom and logs gpui's layout boxes. That found the real bug, a column overflowing its parent by 40px. Without the restriction it would have kept guessing with scroll events.

**Code that has never run.** The direct AMF and Quick Sync encoders, KMS-to-VAAPI capture on Linux and the macOS virtual Xbox pad are all type-checked and built against vendored headers. None of them has run on real AMD, Intel or KMS hardware, or on a Mac with the HID entitlement. The commit messages and the README say that plainly, which I appreciate. 21,828 lines landed in one commit that ends with "Not yet run on AMD / Intel / KMS hardware or an entitled Mac."

**Review caught a security bug that tests couldn't.** An early commit treated Tailscale's CGNAT range, 100.64.0.0/10, as remote so it would use smaller packets. A later commit added video encryption for remote clients and quietly counted the same range as local, so it skipped encryption. A review pass caught it: that range is shared by every customer behind a carrier's NAT, so it isn't your LAN. The same review found that an unsequenced gyro sample could arrive after the reliable "gyro stopped" packet and leave the host spinning forever. CodeRabbit's free tier ran out by PR 12, so most of the review was Claude reviewing Claude's PRs, from a fresh session that hadn't seen the code being written.

**Stale branches make stale screenshots.** When I asked for README screenshots, the first ones showed the old computers screen. The full-width cards I'd asked for two days earlier were sitting in an unmerged PR, and the agent had built from `main`. It noticed when I pointed it out, and it also noticed that `main` had a commit from another session that wasn't pushed yet. It stopped and asked before pushing someone else's work. For the final screenshots it set up throwaway state with a fake "Living Room PC" so my real hosts and my IPv6 address didn't end up in a public README.

**Stacked PRs.** With five roadmap items running at once, the branches ended up merged into each other: `host/fec-blocks` into `net/batched-udp` into `host/rumble` into `input/extended-controllers` into `host/x264-rfi`. It worked, but only because each PR was small and CI ran on every one. I wouldn't do it on purpose again.

## What I'd steal for the next project

- **Port the protocol, don't bind it,** if you'll ever need both ends. The second implementation turns into a test suite for the first.
- **Keep protocol logic sans-IO.** Pairing, RTSP parsing and FEC all have in-memory tests that run in milliseconds on CI machines that can't stream video.
- **Build the benchmark before the optimisations.** A loop that runs both ends in one process with one clock gave numbers I trusted, and it killed more bad ideas than it confirmed good ones.
- **Write down the negative results.** "Encode time does not depend on bitrate" is the most useful sentence in ARCHITECTURE.md.
- **Tell the agent what it's not allowed to do to your machine,** before it finds out the hard way.

## Where it stands

- The client streams end to end from Sunshine on macOS. Windows and Linux are type-checked and unit-tested in CI, and the Windows build has a zero-copy D3D11 path.
- The host streams end to end on macOS with ScreenCaptureKit and VideoToolbox. NVENC is tested on an RTX 4070 Ti, and Linux runs an end-to-end test on Xvfb in CI.
- HDR10 works end to end on macOS, with VideoToolbox Main10 in both directions and EDR rendering.

{{< figure src="/img/moonlight-rs/client-settings.jpg" class="wide" alt="Client settings for resolution, frame rate, bitrate, codecs, HDR and frame pacing" caption="Client settings: resolution, frame rate, bitrate, codec, HDR and frame pacing." >}}
- Nightly builds publish from every green build of `main`, with a one-line installer.

It also has ten app icons. I asked for ten options that followed Apple's design guidelines, picked Tide, and the other nine are a setting now. None of that was on the roadmap.

{{< figure src="/img/moonlight-rs/icons.png" class="wide" alt="Ten moonlight-rs app icon designs: Tide, Amber Crescent, Eclipse, Liquid Glass, Lunar Pad, Moonbeam, Moonrise Display, Play Crescent, Rust Crescent, Signal Moon" caption="All ten icons. Tide is the default, and you can switch in Settings." >}}

Still open: STUN/TURN so the browser client works outside the LAN, a virtual DualSense on the host so touchpad and motion work, touch and pen input in the client, and real hardware for everything I listed under "code that has never run".

{{< figure src="/img/moonlight-rs/docs-site.jpg" class="wide" alt="The moonlight-rs docs site landing page: Game streaming, both ends, in Rust" caption="The docs site, which Claude also designed and redid to match the Tide icon's colours." >}}

The docs and install script are at [arkits.github.io/moonlight-rs](https://arkits.github.io/moonlight-rs/). The code is at [github.com/arkits/moonlight-rs](https://github.com/arkits/moonlight-rs).
