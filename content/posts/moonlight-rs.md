+++
title = "moonlight-rs: a game-streaming client and host in one week of Rust"
date = "2026-11-30"
thumbnail = "/img/moonlight-rs/client-hosts.jpg"
author = "Archit"
description = "Notes from rebuilding the Moonlight client, a Sunshine-compatible host and a WebRTC browser client in Rust, mostly by directing Claude Code."
tags = ["moonlight-rs", "rust", "game-streaming", "gpui", "webrtc", "ai-agents", "dev-log"]
+++

A little after 7 p.m. on November 30, I opened Claude Code in an empty repository and typed:

> I want you to build a high performance Rust based client for moonlight game streaming.
>
> Research the QT client https://github.com/moonlight-stream/moonlight-qt
>
> Use gpui / gpuikit for the UI
>
> Eventually I want to expand the scope to serving the host server also, but thats later on

"Later on" turned out to be roughly three hours. By 8:14 p.m. the first commit had landed with host discovery, PIN pairing, and the streaming client engine; by 10:44 p.m. the host server landed right behind it. That single uninterrupted session ran until nearly 2 a.m., adding reference-frame invalidation, FFmpeg decoding and zero-copy GPU video surfaces for Windows and Linux, HDR10 streaming, and direct NVENC encoding before wrapping up for the night.

Six days later, [arkits/moonlight-rs](https://github.com/arkits/moonlight-rs) sits at 82 commits, 15 merged pull requests, and roughly 28,000 lines of Rust across two main applications:

- **`moonlight`**, a cross-platform desktop client built on [GPUI](https://gpui.rs) that streams from Sunshine, NVIDIA GeForce Experience, or its own Rust host with hardware video decoding and zero-copy presentation.
- **`moonlight-host`**, a Sunshine-compatible game-streaming server that accepts connections from `moonlight-qt` and the official mobile Moonlight apps, plus any modern web browser over WebRTC.

{{< figure src="/img/moonlight-rs/client-hosts.jpg" class="wide" alt="The moonlight-rs client listing a host ready to pair and an offline host it can wake" caption="The client's computers screen. Each host gets one card and one next action: pair, open, resume or wake." >}}

I wrote almost none of that code myself. Across the 61 non-merge commits, 56 carry an Opus 5.5 trailer and the 5 performance-benchmark commits carry Fable 5.2. My job was writing prompts, sending screenshots whenever something looked broken, and choosing what to tackle next. Here is a look at the architectural choices worth stealing for future systems work, along with the places where autonomous coding got weird.

## Why port the protocol instead of wrapping `moonlight-common-c`

Virtually every third-party Moonlight client wraps `moonlight-common-c`, the battle-tested C library that handles everything once a stream starts: encrypted RTSP handshakes, the reliable ENet control channel, RTP video packetization with Reed-Solomon forward error correction (FEC), Opus audio, and controller input. If you only want a prettier desktop UI, writing Rust FFI bindings over `moonlight-common-c` is the obvious move.

I skipped the C bindings because I already knew I wanted to build the host server too. Sunshine speaks the exact same NVIDIA GameStream protocol from the opposite end of the wire, which means implementing the wire format cleanly in pure Rust lets the client and host share every packet parser, cipher suite, and FEC matrix. The Cargo workspace is organized around that symmetry:

- **`moonlight-common`** holds pure sans-IO building blocks: device identity, X.509 certificates, XML discovery payloads, and symmetric pairing state machines for both client and host.
- **`moonlight-stream`** is a clean-room Rust port of the streaming transport in `moonlight-common-c`.
- **`moonlight` and `moonlight-host`** focus almost entirely on platform capture, hardware codecs, UI, and socket glue around those shared crates.

{{< figure src="/img/moonlight-rs/architecture.svg" class="wide" alt="Diagram: the moonlight client and moonlight-host both build on one shared protocol crate" caption="Both apps sit on the same protocol code. The client can stream from Sunshine, and the host can serve moonlight-qt." >}}

Keeping `moonlight-common` strictly sans-IO paid off immediately. Both the client and server pairing state machines are plain Rust structs that consume byte slices and emit byte vectors without touching a network socket. Our unit tests pair the Rust client against the Rust server entirely in memory (including bad-PIN rejection paths) in milliseconds. Sharing the protocol crates also caught bugs from both sides: whenever we fixed `moonlight-host` so stock `moonlight-qt` would accept its packets, any subtle assumption mismatch showed up right away in our own client tests too.

## Three interop bugs you only find by reading the other side

Reading `moonlight-common-c` alone wasn't enough to achieve wire compatibility. Three nasty bugs during week one only made sense once Claude went across the aisle and read Sunshine's host source code:

**Audio FEC uses a completely different Galois matrix from video.** Sunshine protects video packets using `nanors`, a Cauchy Reed-Solomon code over `GF(2^8)`. Our initial audio packetizer reused those same Cauchy parity rows, producing garbled static whenever a lost audio packet was reconstructed. Digging into Sunshine revealed that GameStream audio still uses an older, fixed 4+2 parity matrix inherited from GeForce Experience and OpenFEC (`77 40 38 0e / c7 a7 0d 6c`). Because `moonlight-common-c` hardcodes those eight magic bytes rather than generating them algebraically, it is easy to overlook if you implement video FEC first. Claude fixed the matrix and added an exhaustive test verifying lossless recovery across every possible two-packet drop combination.

**Multi-block 4K keyframes were silently discarded.** Under GameStream, a large encoded video frame can span up to four separate FEC blocks. Every block repeats the start-of-frame flag, and its RTP stream index jumps forward to skip over the previous block's parity packets. Our early depacketizer enforced strict sequence-number continuity across the entire frame, so any 4K IDR keyframe large enough to spill into a second FEC block failed the continuity check and got dropped on the floor. Scoping the continuity check to individual FEC blocks fixed 4K streaming immediately.

**Canceling a pairing attempt caused HTTP 409 collisions.** My very first test pairing against my Windows gaming PC failed with `"A pairing session with this uniqueid already exists"`. When a client initiates pairing, Sunshine holds that session open for five minutes waiting for the user to type the four-digit PIN, and calling `/unpair` does *not* clear an in-flight PIN prompt (in fact, nothing in the protocol can cancel one). Our UI's Cancel button had been firing `/unpair` and discarding its local session state, causing every subsequent retry within five minutes to collide with the orphaned session on the host. After one screenshot of my error log, Claude updated the client to remember pending pairing sessions per host and re-display the active PIN whenever you click back into that computer card.

## A single-process benchmark loop sharing one clock

The highest-leverage prompt I typed all week was this one:

> build a local benchmark loop to test performance improvements. perhaps run client and server on same machine and pipe a test stream and collect metrics. establish a baseline and then iterate on improvements using the benchmark

Claude built `moonlight-bench`, a harness that spins up both `moonlight-host` and `moonlight` inside a single OS process over loopback. Running both ends in one address space sounds like a toy shortcut, yet it eliminates the hardest problem in streaming measurement: clock skew. Because the capture thread and decoder thread read the exact same monotonic `Instant`, glass-to-decoder pipeline latency becomes an exact subtraction rather than an NTP estimate, while per-thread CPU utilization comes straight from macOS Mach `thread_info` calls. Paired with `scripts/bench.sh` to archive labeled baseline runs, the agent could test an optimization hypothesis and verify the delta in seconds.

Our initial baseline was humbling. Computing Reed-Solomon FEC parity on the host burned **4.3 ms** on every 4K60 frame (and a staggering **49 ms** on a 1 MB IDR keyframe) because the `GF(2^8)` multiplication loop was doing scalar byte-by-byte table lookups. Claude split each byte multiplication into two 16-entry 4-bit nibble lookup tables that fit entirely inside vector registers, allowing a single SIMD shuffle instruction (`vqtbl1q_u8` on ARM NEON, `pshufb` on x86 SSSE3/AVX2) to compute 16 Galois multiplies in parallel while writing payload and parity packets into one contiguous slab:

{{< figure src="/img/moonlight-rs/fec-speedup.svg" class="wide" alt="Bar chart: packetize plus FEC went from 4.3 ms to 0.10 ms per 4K60 frame, and from 49 ms to 0.84 ms per 1 MB keyframe" caption="The same Reed-Solomon math, one shuffle instruction per 16 bytes instead of one table lookup per byte." >}}

| Benchmark on an M3 Pro | Baseline | Optimized |
|---|---|---|
| Host packetize + FEC (4K60 frame @ 80 Mbps) | 4.3 ms | 0.10 ms |
| Host packetize + FEC (1 MB keyframe) | 49.0 ms | 0.84 ms |
| Client FEC reassembly (4K60 frame @ 5% packet loss) | 0.87 ms | 0.038 ms |
| 4K60 full loopback (FPS / capture-to-decoder latency) | 34 fps / 29.5 ms | 60 fps / 17.9 ms |
| 1080p120 full loopback (FPS / capture-to-decoder latency) | 104 fps / 9.0 ms | 119 fps / 7.5 ms |

Getting full 4K60 loopback from 34 fps up to a locked 60 fps took more than SIMD FEC, though. `moonlight-bench` showed the host's hardware-encode stage burning 26 ms per frame while sitting at just 19% CPU, proving the bottleneck was fixed media-engine latency inside Apple's `VideoToolbox` rather than CPU saturation. On the M3 Pro, VideoToolbox's low-latency rate-control path simply couldn't sustain 4K60 throughput, whereas its standard hardware path could; the host now detects encoder queue backpressure and drops out of low-latency mode automatically when 4K60 falls behind.

{{< figure src="/img/moonlight-rs/frame-budget.svg" class="wide" alt="Bar: of a 17.4 ms frame, about 14 ms is hardware encode, 2.3 ms is decode, and about 1.1 ms is everything else" caption="After the fixes, the code we control is a thin orange sliver. The rest belongs to the video hardware." >}}

Just as valuable were the dead ends that `moonlight-bench` disproved in minutes instead of days. None of the following changed VideoToolbox hardware encode latency at all:

- Pipelining new frames into the encoder before the previous frame finished (the hardware serializes them internally).
- Toggling `RealTime`, encoder speed/power hints, or full vs. video pixel-range flags.
- Lowering target bitrate (1440p took 14 ms per frame whether encoded at 80 Mbps, 20 Mbps, or under 1 Mbps).
- Artificially inflating `ExpectedFrameRate` above the true capture cadence.

One counterintuitive parameter *did* move the needle: driving the exact same 1080p resolution at a *higher* actual frame cadence clocked the media engine higher, dropping per-frame encode latency from 9 ms at 60 fps down to 6 ms at 120 fps. Claude documented every one of those negative results in `ARCHITECTURE.md` so future sessions wouldn't waste cycles re-testing them.

Two smaller transport wins fell out of the same benchmark loop. First, replacing a 1 ms polling `sleep` on the host's ENet control thread with a blocking socket read cut median input latency from 1.2 ms to 0.3 ms while halving that thread's CPU footprint. Second, once packetization + FEC dropped below 1% of a single core even at 4K120 (150 Mbps), individual UDP socket syscalls became the dominant transport cost; batching bursts of 32 RTP packets into a single Linux `sendmsg` with `UDP_SEGMENT` (GSO) on the host and `recvmmsg` on the client cut loopback send overhead from 0.48 µs down to 0.11 µs per packet.

## Recovering from packet loss without full keyframes

When network congestion drops more packets in a row than Reed-Solomon FEC can reconstruct, naive streaming protocols ask the encoder for a fresh IDR keyframe. On an 80 Mbps stream, firing a multi-megabyte keyframe at the exact instant Wi-Fi is choking only makes the stutter worse.

Reference Frame Invalidation (RFI) avoids that death spiral: the client reports which frame numbers failed to decode, and the host instructs its hardware encoder to predict the very next P-frame exclusively from an older, known-good reference frame predating the loss. Instead of a massive IDR spike, you pay for a slightly larger P-frame and keep moving.

Because every hardware encoder exposes reference management differently, teaching `moonlight-host` universal RFI took three separate driver backends:

- **NVIDIA NVENC** exposes `NvEncInvalidateRefFrames` natively, so `moonlight-host` drives the NVENC SDK directly rather than going through FFmpeg's generic wrapper.
- **Software x264** implements `x264_encoder_invalidate_reference`, which FFmpeg's `libx264` wrapper never exposes. Whenever software H.264 is selected, the host links directly against `libx264` with FFmpeg's exact `zerolatency` presets so it can invoke invalidation directly.
- **AMD AMF, Intel Quick Sync, and Apple VideoToolbox** lack arbitrary frame invalidation and instead expose explicit Long-Term Reference (LTR) slots. A shared state machine in `video/ltr.rs` pins a clean frame into a rotating LTR slot four times a second; whenever packet loss hits frame `N`, it invalidates any slot holding frame `N` or newer and forces the next frame to predict directly from the freshest surviving LTR slot (only falling back to a full IDR if every slot was wiped out).

{{< figure src="/img/moonlight-rs/ltr-recovery.svg" class="wide" alt="Diagram: frame 10 is lost, frames 11 to 13 depend on it, and frame 14 is encoded from long-term reference frame 8" caption="The long-term reference planner. Frame 14 skips over the damage and predicts from frame 8." >}}

Claude wrote the exact kind of end-to-end verification test I wish every codec project had: it encodes a synthetic video sequence with x264, intentionally drops packets mid-stream, feeds the surviving packets plus RFI feedback back through an FFmpeg decoder, and measures pixel error against the ground-truth frames. Without RFI, corrupted macroblocks diverge by up to `137` out of `255`; with RFI active, the worst 16×16 block stays within `0.16` of lossless, and under 20% simulated packet loss the host recovers smoothly via 178 RFI updates and zero full IDR keyframes.

## Adding a WebRTC front door for browsers

Halfway through the week, I asked whether we could connect to `moonlight-host` straight from a browser tab with zero client install. Browsers cannot speak NVIDIA's GameStream protocol directly: GameStream requires raw UDP sockets and mutual TLS client-certificate authentication, neither of which browser sandboxes allow.

Instead of proxying through an external gateway, `moonlight-host` grew a built-in WebRTC server: it serves a lightweight web client over HTTPS on port `47990` and streams media over WebRTC on port `47992` powered by [str0m](https://github.com/algesten/str0m), a pure-Rust sans-IO WebRTC stack that fit right into our existing architecture.

The WebRTC pipeline taps into the exact same screen-capture and hardware-encoding loop as native GameStream clients. Browser input travels back over two separate WebRTC data channels: keyboard presses, mouse clicks, and scroll wheels ride a reliable ordered channel, while high-frequency mouse deltas and gamepad axes ride an unordered, unreliable channel where dropping a stale sample beats stalling behind head-of-line retransmission. Encoder bitrate dynamically tracks `str0m`'s send-side congestion estimate up to the user's configured ceiling, and because browsers gate the Gamepad API behind secure contexts, pairing uses the host's self-signed TLS certificate alongside a short access code displayed in the host UI:

{{< figure src="/img/moonlight-rs/host-app.jpg" class="wide" alt="The moonlight-rs host desktop app showing its address, detected encoders and the browser client's access code" caption="The host app. The browser address and access code are under Play in a browser." >}}

## What went wrong along the way

**Sharing a desktop with an autonomous UI agent.** Twice during the week, Claude did something on my Mac that physically startled me. The first time, while investigating why the client's Settings view wouldn't scroll, it injected synthetic macOS scroll-wheel events, hijacking my real cursor mid-sentence while I was working in another window. The second time, while testing WebRTC audio in headless Chrome, it launched `moonlight-host --audio tone` and blasted an unannounced 440 Hz test sine wave out of my studio monitors. My immediate prompt was:

> HOLY FUCK YOU PLAYED SOMETHING. THAT SCARED ME

Both times Claude stopped immediately, apologized, and wrote strict rules into its persistent memory: never synthesize OS input events on the host desktop, and always pass `--audio silence` and `--mute-audio` during automated browser runs. Forced off synthetic mouse scrolling, it actually engineered a much cleaner diagnostic: adding a debug environment variable that boots the Settings pane pre-scrolled to the bottom and dumps GPUI's computed layout bounds to stdout, which immediately pinpointed a flex column overflowing its parent container by 40 pixels.

**Hardware backends that have only compiled, never run.** Direct AMD AMF encoding, Intel Quick Sync encoding, Linux KMS-to-VAAPI zero-copy capture, and macOS virtual Xbox controller emulation all compile cleanly and pass type checks against vendored SDK headers in CI, yet none of them have executed on physical AMD/Intel GPUs, bare-metal Linux KMS, or an Apple-entitled DriverKit Mac. Both the commit logs and the README call that out explicitly, including a 21,828-line hardware-backend commit whose message ends plainly with *"Not yet run on AMD / Intel / KMS hardware or an entitled Mac."*

**A fresh-context security review caught what unit tests missed.** An early networking commit classified Tailscale's CGNAT address block (`100.64.0.0/10`) as "remote" so MTU packet sizing would stay conservative over WireGuard tunnels. Days later, a separate commit added mandatory video encryption for remote WAN clients while exempting trusted local LAN addresses, and mistakenly listed `100.64.0.0/10` as local, silently disabling video encryption across the entire shared carrier-grade NAT space! Because CodeRabbit's free tier ran out around PR #12, I had fresh Claude sessions (with zero memory of writing the code) review incoming PRs cold. One of those review passes caught both the CGNAT encryption bypass and an input ordering race where an unreliable UDP gyroscope packet arriving one millisecond after a reliable `"gyro stopped"` event could leave the host camera spinning indefinitely.

**Unmerged branches and real IPs in screenshots.** When I asked for fresh README screenshots, the first batch still showed an older multi-column host grid because the full-width redesign from two days earlier was still sitting on an unmerged branch while the screenshot agent built `main`. When I pointed it out, the agent also noticed an unpushed commit from a sibling session sitting on local `main` and paused to ask before pushing someone else's work. For the final public screenshots, it seeded a disposable config directory populated with a fictional `"Living Room PC"` so none of my real hostnames or IPv6 addresses leaked into GitHub.

**Tangled stacked PRs.** Running five feature tracks in parallel resulted in a five-deep branch dependency chain (`host/fec-blocks` → `net/batched-udp` → `host/rumble` → `input/extended-controllers` → `host/x264-rfi`). Everything eventually landed cleanly only because individual diffs were small and CI gated each merge, though I wouldn't stack five agent branches like that intentionally again.

## Patterns I'm stealing for future projects

- **Implement the wire protocol yourself when you control both endpoints.** Writing the server turns into a ruthless integration test suite for the client, and vice versa.
- **Keep protocol state machines sans-IO.** Testing PIN pairing, RTSP negotiation, and packet-loss FEC in memory takes milliseconds on headless CI runners that have no GPU or display.
- **Build a single-clock benchmark harness before optimizing.** Running host and client in one process gave us microsecond-accurate latency numbers and killed four plausible-sounding VideoToolbox myths in an afternoon.
- **Document negative benchmark findings in the repo.** *"VideoToolbox encode latency does not vary with target bitrate"* is easily the highest-value sentence in `ARCHITECTURE.md`.
- **Set explicit host-machine boundaries upfront,** before an agent hijacks your trackpad or blasts a 440 Hz test tone at midnight.

## Current status

- **Client:** Streams end-to-end from Sunshine and `moonlight-host` on macOS (including full HDR10 via VideoToolbox Main10 and Apple EDR). Windows and Linux builds pass CI type and unit suites, including a zero-copy D3D11va presentation path on Windows.
- **Host:** Streams end-to-end on macOS via ScreenCaptureKit + VideoToolbox, on Windows/Linux NVIDIA GPUs via direct NVENC (tested on an RTX 4070 Ti), and under Xvfb in Linux CI.
- **Releases:** Every green commit on `main` publishes automated nightly binaries alongside a one-line shell installer.

{{< figure src="/img/moonlight-rs/client-settings.jpg" class="wide" alt="Client settings for resolution, frame rate, bitrate, codecs, HDR and frame pacing" caption="Client settings: resolution, frame rate, bitrate, codec, HDR and frame pacing." >}}

Along the way, the app also picked up ten switchable app icons after I asked for ten Apple-HIG-compliant candidates, chose *Tide* as the default, and kept the other nine in Settings as a bonus:

{{< figure src="/img/moonlight-rs/icons.png" class="wide" alt="Ten moonlight-rs app icon designs: Tide, Amber Crescent, Eclipse, Liquid Glass, Lunar Pad, Moonbeam, Moonrise Display, Play Crescent, Rust Crescent, Signal Moon" caption="All ten icons. Tide is the default, and you can switch in Settings." >}}

Still left on the roadmap: STUN/TURN traversal so the WebRTC browser client works across WANs, virtual DualSense controller emulation on the host for touchpad and motion passthrough, touch/stylus input in the desktop client, and physical hardware validation for the AMF, Quick Sync, and Linux KMS backends.

{{< figure src="/img/moonlight-rs/docs-site.jpg" class="wide" alt="The moonlight-rs docs site landing page: Game streaming, both ends, in Rust" caption="The docs site, which Claude also designed and redid to match the Tide icon's palette." >}}

Documentation and the one-line installer are up at [arkits.github.io/moonlight-rs](https://arkits.github.io/moonlight-rs/), and the source lives at [github.com/arkits/moonlight-rs](https://github.com/arkits/moonlight-rs).
