+++
title = "FLYBY2: Four Tries at a 90s Screensaver"
date = "2026-12-08"
thumbnail = "/img/flyby/classic.jpg"
author = "Archit"
description = "Three ports of Soji Yamakawa's FLYBY2 that looked right and weren't, then a Rust port that matches the original C bit for bit, and a flight sim built around it."
tags = ["flyby", "rust", "webgpu", "wasm", "retro", "ai-agents", "dev-log"]
+++

FLYBY2 is a 1990s Windows screensaver written by Soji Yamakawa, who later created *YS Flight Simulator*. On launch, a fighter jet flies one of six aerobatic maneuvers over an airfield while a virtual camera on the ground pans to track it. The sky is flat blue, the ground is olive green crossed with a thin blue grid, and the jet trails a ribbon of smoke before the show picks a new aircraft and a new maneuver and repeats forever.

In 2022, Soji released the original source code under a BSD license: roughly 110,000 lines of C. About half of that codebase is his custom 3D software-rendering library, *Blue Impulse*, and another third is the screensaver's 25 aircraft models baked directly into compiled C arrays.

{{< figure src="/img/flyby/classic.jpg" class="wide" alt="FLYBY2's classic look: a Su-27 climbing away from the runway, a flat blue sky, olive ground and a thin blue grid" caption="The ported original renderer, five seconds into the default show. Given the same frame times, the 1990s C code draws exactly this." >}}

Over the past year, I tried four separate times to bring FLYBY2 to the browser with AI coding agents. The first three attempts looked plausible at a glance and were quietly wrong underneath. The fourth matches the 1990s C renderer pixel for pixel, and once that foundation couldn't drift, we grew a modern flight simulator around it. This post is mostly about what changed between try three and try four.

{{< figure src="/img/flyby/attempts.svg" class="wide" alt="Timeline of four attempts: React and Three.js in December 2025, TypeScript and WebGPU in March 2026, TypeScript and WebGL2 in September 2026, and Rust in December 2026, the only one checked against the original" caption="Every attempt started over." >}}

## Three tries that looked right

**Attempt 1: December 2025 (React and Three.js).** I actually wrote an enthusiastic blog post about this version at the time. Claude translated the C structs into TypeScript, preserved the original turn rates, and bolted on a CRT post-processing shader, a live telemetry panel, and a camera that cut to random angles. I called it vibe coding and felt pretty proud of it. Looking back, it was a fun WebGL toy wearing FLYBY2's aircraft models, not FLYBY2 itself: it added flourishes the original never had while giving us zero way to verify the behavior it claimed to preserve.

**Attempt 2: March 2026 (TypeScript and WebGPU).** Determined to get real parity on the second try, I had the agent write ten detailed subsystem specification documents before touching implementation code. Its parsers for the original model, airfield, and terrain formats were genuine and worked properly. Even so, when the agent ran its own validation pass afterward, it had to admit how much had slipped through the cracks:

> The previous docs overstated completion. The current codebase has the core port structure in place, but several original rendering and behavior paths are still missing or diverge from the screensaver.

By July that branch had accumulated a drivable car mode, a downtown city map, and a refactored flight-physics engine, none of which brought it a single pixel closer to the actual screensaver.

**Attempt 3: September 2026 (TypeScript and WebGL2).** I started in a clean directory with a short four-sentence prompt asking strictly for visual and functional accuracy on WebGL. This attempt came back with the cleanest UI of the bunch and loaded the authentic data files, yet because it rendered everything through its own WebGL pipeline, "accurate" still meant whatever looked close enough to the agent's eye.

{{< figure src="/img/flyby/attempt-webgpu.jpg" class="wide" alt="The March 2026 WebGPU port: a small aircraft over olive ground next to a large telemetry sidebar with attitude indicators and charts" caption="Try two. The sidebar got more attention than the scene." >}}

{{< figure src="/img/flyby/attempt-webgl.jpg" class="wide" alt="The September 2026 WebGL2 port: a blue and yellow F/A-18 against a blue sky with a polished playback bar labelled F/A-18 Blue Angels" caption="Try three. Lovely. The original never looked like this." >}}

All three failures shared the exact same root cause: nothing in the loop could tell the agent when its code was wrong. Each agent was comparing its render against a prose description of FLYBY2 (or its own vague impression of what a flight screensaver ought to look like), and prose specs are dangerously easy to satisfy.

## Try four: building an oracle first

On December 6, I opened Claude Code in the repository and started over from zero:

> I want to redo this entire project from scratch using Rust. Create a new branch - rust-dec-2026. Delete all of the current code - you can analyze if you want, but its not good. Analyze the FLYBY2 original source code. Implement in Rust - target web, macos, linux, windows native. focus on web. Focus on porting the original screensaver without any enhancements. Focus on 100% accuracy and parity with the source

Forty-four minutes later, Claude reported that the new Rust port matched the original C renderer pixel for pixel across all 105 test frames it ran. Twelve minutes after that, it was deployed live at [flyby.archit.xyz](https://flyby.archit.xyz/).

The breakthrough was stopping all attempts to *describe* the original program and simply compiling it into a test oracle instead. Inside `tools/ref/`, Claude compiled Soji's unmodified C source files against a tiny shim of fake Win32 headers that redirect Windows GDI drawing calls into an in-memory framebuffer. By scripting `clock()` so both executables see identical frame timestamps, a test script can render any frame from both the 1990s C code and the new Rust port and diff the raw pixel buffers byte for byte.

{{< figure src="/img/flyby/harness.svg" class="wide" alt="Diagram: the original C sources are built by tools/ref with clang as x86-64 code against fake Win32 headers and run under Rosetta. The Rust port renders the same frames. The two framebuffers are compared" caption="Once the original is a program you can run, \"is it right?\" has a yes or no answer." >}}

Once a byte-level oracle exists, an agent cannot talk itself into calling "close enough" done. And because the fastest path to bit-exact output is faithful transcription, the Rust port mirrors Blue Impulse down to its strangest implementation details:

- Polygon rasterization walks scanlines using the exact same fixed table of 14 edge crossings per row.
- Colors are quantized to 16-bit RGB (5 bits per channel), matching the original Win32 off-screen bitmap format.
- Geometry draws through the same depth-sorted BSP/tree structure, preserving the exact tie-breaking rules when two polygons share equal depth.

To keep future edits honest, the project's `AGENTS.md` instructs every agent to mirror the C expressions quirk for quirk, and forbids "cleaning up" integer math or loop bounds without re-verifying against the reference harness. Twelve representative frame hashes live directly in `tests/golden_frames.txt` so `cargo test` can verify bit-exactness on macOS, Linux, and Node/Wasm even without the C compiler toolchain installed.

## What the shipped binary knew that the source code didn't

Alongside the C source release, the repository also included the actual compiled binaries that Windows users ran (`flyby2_s.scr` and two standalone executables). Inspecting those PE binaries uncovered four behaviors you would never guess from reading the C source in isolation:

**The "random" airshow is identical on every PC.** Reading the C code, you see `srand(time(NULL))` right at startup, so you naturally assume every launch plays a fresh show. In reality, the shipped `.scr` binary is a 64-bit executable linked against Microsoft's Universal CRT, which stores `rand()` state in thread-local storage. `srand(time(NULL))` runs on the main Win32 window thread, whereas every subsequent `rand()` call happens on a newly spawned simulation worker thread whose PRNG state starts at the default seed of `1`. As a result, the shipped Windows screensaver has played the exact same sequence of jets and maneuvers on every computer since the day it was compiled. Our Rust port defaults to seed `1` to match.

{{< figure src="/img/flyby/rand-threads.svg" class="wide" alt="Diagram: srand(time) runs on the window thread. A worker thread is created, its rand state starts at 1, and all rand calls happen there" caption="The clock seed lands on a thread that never asks for a random number." >}}

**The camera only ever uses half the airfield.** When picking a viewing angle around the runway, the C code computes `rand() % 0x10000`, using a binary angle format where `0x10000` (65,536) represents a full 360-degree circle. Because Microsoft's `RAND_MAX` is `32767` (`0x7fff`), the camera never steps onto the southern half of the compass. We kept that quirk too.

**Accidental white smoke flashes from `0.0 / 0.0`.** Deep in the standalone app's smoke-shading routine, an edge-case color check divides zero by zero, casts the resulting `NaN` float to a 32-bit integer, and adds it into every smoke color channel. On x86-64 hardware, casting `NaN` to a signed integer yields the integer-indefinite sentinel `0x80000000`, which wraps the bit math so ribbon segments whose lighting calculation lands on an odd number suddenly flash pure white. ARM64 converts `NaN` to `0` instead, so to reproduce the real Windows output on an Apple Silicon Mac, Claude had to compile the C reference binary for `x86_64` and run it under Rosetta.

**Deliberate polygon dropping under heavy smoke.** Blue Impulse allocates three fixed 128 KiB scratch arenas per frame instead of calling `malloc` during rendering. Whenever a long smoke ribbon blows past that memory budget, the original engine silently drops the remaining polygons for that frame. Our Rust port tracks byte allocations against the exact struct sizes of a 64-bit MSVC build so it drops the exact same polygons at the exact same moment.

{{< figure src="/img/flyby/ribbon.jpg" class="wide" alt="A Su-27 pulling out of a loop, trailing a grey smoke ribbon with a white segment near the bottom" caption="Ribbon smoke from the original renderer. The trail is one node per frame, capped at 1,000, so how long it lasts depends on your frame rate. That's in the original too." >}}

In my December 2025 write-up, I argued that porting retro software means preserving its magic numbers because they define how it feels. That turned out to be only half true: if you don't preserve the bugs too, you're just writing a cover version.

Within another hour, Claude had also ported the standalone application (both its software-rendered and OpenGL paths) plus the hidden `T`-key snapshot renderer, which re-renders the active frame with per-pixel lighting into an uncompressed 640×480 TIFF file. Every generated TIFF matched the C reference byte for byte. When I asked what else the standalone executable actually added on top of the screensaver, the answer was "almost nothing": just the TIFF hotkey, four smoke styles, and a playback-speed flag, all of which folded cleanly into options inside one unified app.

## Building a modern game engine around a frozen core

Once we had a verified classic core locked down by golden-frame hashes, I felt comfortable asking for the exact opposite of "no enhancements":

> we are working on enhancing the flyby engine. i want to modernize this codebase and make it into a real game engine + simulator. implement a menu system ... make it look nice! make it look like half life source engine UI.

What kept this expansion from breaking parity like Attempts 1 through 3 was a strict two-layer boundary in the codebase. The authentic port inside `src/impulse/`, `src/aurora/`, and `src/flyby.rs` is frozen and guarded by the golden hash suite. Every enhancement lives in separate modules (`src/engine/`, `src/sim/`, `src/gpu/`, `src/audio/`, and `src/ui/`), which can inspect the classic state and reuse its aircraft meshes, provided Classic mode at default settings continues to emit the exact 1990s pixels.

For the interface, Claude built a custom software UI renderer modeled directly after Valve's classic Half-Life 2 / Source Engine VGUI, rendered with Wine's open-source Tahoma replacement font. Every graphics toggle and sim parameter is backed by a typed console variable (`cvar`), keys are rebindable, and pressing backtick drops down a live developer console with tab completion.

{{< figure src="/img/flyby/menu.jpg" class="wide" alt="FLYBY2's main menu in a Half-Life 2 style: a large FLYBY² title and menu items Start Flight, Air Show, Free Flight, New Flight, Options, Developer Console and Render TIFF Snapshot, over a Su-27 climbing through clouds" caption="The main menu runs over the live show. The status line says it all: Classic show, seed 1." >}}

{{< figure src="/img/flyby/options.jpg" class="wide" alt="The Options dialog on the Effects tab with colour grading, bloom, depth of field, filmic tone mapping, motion blur, shadows, mountains and a clouds slider" caption="Options, Effects tab. Everything here is a cvar you can also set from the console or the URL." >}}

Alongside the classic software rasterizer sits a brand-new hardware renderer written on `wgpu`, running natively over Metal, Vulkan, or DX12 and in browsers over WebGPU or WebGL 2. It ingests the exact aircraft geometry and transforms from the port (with a dedicated unit test verifying that its projection matrix maps 3D world points to the exact same screen coordinates as Blue Impulse), then layers on modern rendering features: hardware depth buffering, MSAA, smooth normals, atmospheric fog, volumetric clouds, cascaded shadow maps, bloom, ACES filmic tone mapping, autofocus depth of field locked onto the tracked jet, and camera motion blur that keeps the aircraft crisp against a streaking background.

{{< figure src="/img/flyby/two-renderers.jpg" class="wide" alt="The same moment rendered twice: on the left, the original software renderer with a dark Su-27 on flat blue; on the right, the GPU renderer with the same pose against clouds" caption="Seed 1, twelve seconds in, both renderers. Same jet, same pose, same camera. R switches between them." >}}

## Air shows and free flight

Because Classic mode moves a single jet along pre-scripted rails, the simulator layer adds a true 120 Hz fixed-timestep aerodynamics model independent of display refresh rate. It models angle-of-attack lift with stall drop-off, induced and parasitic drag, altitude-dependent thrust decay, turbine spool lag, and a fly-by-wire pitch controller. Using that flight model, AI wingmen fly multi-ship aerobatic routines scripted in a tiny domain-specific language:

```text
maneuver "Half Cuban"
  entry 170 300     // speed m/s, altitude m
  smoke on
  pull 225 4.5      // pull through 225 degrees at 4.5 g
  roll 180          // half roll
  pull 45 3
  smoke off
  level 2
end
```

Thirteen aerobatic figures ship out of the box, ranging from simple inside loops to crisp four-point hesitation rolls. Switching to Free Flight hands the stick to you via keyboard or gamepad with a military HUD displaying airspeed, altitude, throttle percentage, G-load, and angle of attack. Fly more than five kilometers past the runway perimeter and the flat airfield gives way to procedural mountain ranges, complete with a GPWS `PULL UP` warning whenever your velocity vector intersects terrain within eight seconds. You can even drag and drop any `.glb` 3D model onto the browser tab to swap your own aircraft into the show.

{{< figure src="/img/flyby/airshow.jpg" class="wide" alt="Three white and blue T-4 jets of a display team in close formation over the runway, with the background softly out of focus" caption="Air show mode. A three-ship formation with the background out of focus, because the depth of field locks onto the lead jet." >}}

{{< figure src="/img/flyby/flight.jpg" class="wide" alt="Chase view of a jet flying over olive fields toward mountains, with a HUD showing 684 km/h, altitude 346 m, throttle 70%, 1.0 g and angle of attack 3" caption="Free flight, chase camera." >}}

## Hitting 120 fps

Piling on all of those post-processing passes took a heavy toll on frame times. Running at full Retina resolution on my M3 Pro MacBook Pro, the native build dipped to 53 fps and Chrome WebGPU hovered around 64 fps with roughly half its frames missing vblank. I sent over a four-line directive:

> work on improving the performance. establish basline fps. profile and identify bottleneck. target 120fps. do not stop until achieved

{{< figure src="/img/flyby/fps.svg" class="wide" alt="Bar chart: native window from 53 to 220 fps, native full screen from about 53 to 347 fps, Chrome WebGPU from 64.5 fps with half the frames late to 120 fps with none late" caption="Same machine, same scene, about 35 minutes apart." >}}

Profiling immediately pinpointed the culprit: out of a 19 ms frame budget, 17 ms was going straight into depth of field and bloom, whose blur kernels were sampling up to 180 texels per pixel at native Retina resolution. Claude moved depth of field to half resolution and bloom to quarter resolution, added a lightweight tile-max circle-of-confusion pre-pass so flat regions could early-out with far fewer taps, and wrote a depth-aware bilateral upsampler to preserve razor-sharp silhouettes on the in-focus aircraft. (The first pass at that upsampler left a dark halo around the wings against bright clouds, which took one extra shader iteration to clean up.) Thirty-five minutes later, Chrome ran locked at 120 fps with zero late frames, and native fullscreen cleared 340 fps.

## Where it ended up

Three days and 45 commits after *"delete all of the current code"*, the codebase sits at roughly 26,000 lines of Rust and WGSL, split almost evenly between 12,000 lines for the frozen classic port and 14,000 lines for the modern engine and flight simulator. It compiles to WebAssembly for the browser, builds natively for macOS, Linux, and Windows, and even works as an authentic multi-monitor Windows screensaver if you rename the Windows executable to `flyby2.scr`.

If I could send four notes back to myself a year ago:

- **Build an executable oracle before writing port code.** Three attempts drifted because "accurate" was a vibe check. Attempt four converged in 44 minutes because "accurate" was a byte diff the agent could run 105 times in a loop.
- **Inspect the shipped binary, not just the source release.** Thread-local `rand()` seeding and x86-64 `NaN` smoke flashes only exist at the intersection of the source code, the compiler, and the C runtime that actually shipped.
- **Freeze the verified core before modernizing.** Locking the port behind golden frame hashes let us pile on cascaded shadows, wgpu shaders, and 120 Hz flight physics without ever breaking Classic mode.
- **"Ship the vibe first" is backwards for preservation.** Vibe coding is great for greenfield toys; for a faithful port, the subtle quirks *are* the whole point, and you will never stumble onto them by guessing.

You can try it right in your browser at **[flyby.archit.xyz](https://flyby.archit.xyz/)**. Press `Esc` for the Source-style menu, `F3` to cycle between Classic, Air Show, and Free Flight, `V` to switch camera views, `R` to toggle live between the 1990s software rasterizer and the `wgpu` renderer, or backtick (`` ` ``) for the developer console. Appending `?gpu=0` to the URL boots straight into the bit-exact software renderer. All of the source code is up at [github.com/arkits/flyby](https://github.com/arkits/flyby), with detailed binary-parity notes in `docs/PARITY.md`.
