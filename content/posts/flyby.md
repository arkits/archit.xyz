+++
title = "FLYBY2: Four Tries at a 90s Screensaver"
date = "2026-12-08"
thumbnail = "/img/flyby/classic.jpg"
author = "Archit"
description = "Three ports of Soji Yamakawa's FLYBY2 that looked right and weren't, then a Rust port that matches the original C bit for bit, and a flight sim built around it."
tags = ["flyby", "rust", "webgpu", "wasm", "retro", "ai-agents", "dev-log"]
+++

FLYBY2 is a Windows screensaver from the 90s by Soji Yamakawa, who later made YS Flight Simulator. A jet flies one of six manoeuvres over an airfield while a camera on the ground tracks it. The sky is flat blue, the ground is olive with a blue grid, and the jet leaves a smoke ribbon. Then it picks another jet and another manoeuvre, forever.

Soji released the source in 2022 under a BSD licence. It's about 110,000 lines of C. Half of that is his own 3D library, Blue Impulse, and a third is the screensaver's 25 aircraft models compiled in as C arrays.

{{< figure src="/img/flyby/classic.jpg" class="wide" alt="FLYBY2's classic look: a Su-27 climbing away from the runway, a flat blue sky, olive ground and a thin blue grid" caption="The ported original renderer, five seconds into the default show. Given the same frame times, the 1990s C code draws exactly this." >}}

I've tried to bring it to the browser four times. The first three looked plausible and were wrong. The fourth matches the original exactly, and then grew into a small flight simulator. This post is mostly about what changed between try three and try four.

{{< figure src="/img/flyby/attempts.svg" class="wide" alt="Timeline of four attempts: React and Three.js in December 2025, TypeScript and WebGPU in March 2026, TypeScript and WebGL2 in September 2026, and Rust in December 2026, the only one checked against the original" caption="Every attempt started over." >}}

## Three tries that looked right

**December 2025, React and Three.js.** I wrote a post about this one at the time. Claude converted the C structs to TypeScript, kept the original turn rates, and added a CRT shader, a telemetry panel and a camera that jumped to random angles. I called it vibe coding and was pleased with it. It was a nice WebGL toy with FLYBY2's aircraft in it. It wasn't FLYBY2. It added things the original never had, and it had no way to check the things it kept.

**March 2026, TypeScript and WebGPU.** This time I wanted parity, so the agent wrote ten spec documents first, one per subsystem, and then the code. Parsers for the original model, field and terrain formats were real and worked. Then its own validation report said this:

> The previous docs overstated completion. The current codebase has the core port structure in place, but several original rendering and behavior paths are still missing or diverge from the screensaver.

By July it also had a car mode, a downtown map and a flight physics refactor. None of that brought it closer to the screensaver.

**September 2026, TypeScript and WebGL2.** A fresh directory and a four-sentence prompt asking for visual and functional accuracy with WebGL. It came out with the nicest UI of the four and used the original data files. It also had its own renderer, so "accurate" was whatever the agent judged close enough.

{{< figure src="/img/flyby/attempt-webgpu.jpg" class="wide" alt="The March 2026 WebGPU port: a small aircraft over olive ground next to a large telemetry sidebar with attitude indicators and charts" caption="Try two. The sidebar got more attention than the scene." >}}

{{< figure src="/img/flyby/attempt-webgl.jpg" class="wide" alt="The September 2026 WebGL2 port: a blue and yellow F/A-18 against a blue sky with a polished playback bar labelled F/A-18 Blue Angels" caption="Try three. Lovely. The original never looked like this." >}}

All three had the same problem. Nothing told the agent when it was wrong. It compared its output to a description of the original, or to its memory of the original, and both are easy to satisfy.

## Try four

On December 6 I opened Claude Code in the repo and typed:

> I want to redo this entire project from scratch using Rust. Create a new branch - rust-dec-2026. Delete all of the current code - you can analyze if you want, but its not good. Analyze the FLYBY2 original source code. Implement in Rust - target web, macos, linux, windows native. focus on web. Focus on porting the original screensaver without any enhancements. Focus on 100% accuracy and parity with the source

44 minutes later it reported that the Rust port matched the original C pixel for pixel in all 105 comparisons it ran. Twelve minutes after that it was live on flyby.archit.xyz.

The trick was to stop describing the original and run it instead. `tools/ref/` compiles Soji's C sources, unmodified, into a reference binary. Small fake Win32 headers send GDI's drawing calls into a block of memory. `clock()` is scripted, so both programs see the same frame times. Then a script renders the same frames from both and compares the bytes.

{{< figure src="/img/flyby/harness.svg" class="wide" alt="Diagram: the original C sources are built by tools/ref with clang as x86-64 code against fake Win32 headers and run under Rosetta. The Rust port renders the same frames. The two framebuffers are compared" caption="Once the original is a program you can run, \"is it right?\" has a yes or no answer." >}}

With an oracle, the agent can't talk itself into being done. And the cheapest way to match the original exactly is to copy it, so the port is a transcription. The polygon fill uses the same scanline walk, with the same table of 14 edge crossings per row. Colour is 16-bit, 5 bits per channel, like the original's off-screen bitmap. Polygons are drawn in the same depth-sorted tree, with the same tie-breaking for equal depths. The project's AGENTS.md tells every agent to mirror the C code expression for expression, quirks included, and never to tidy arithmetic or loop structure without re-running the checks.

Twelve of the reference frames are stored as hashes in `tests/golden_frames.txt`, so `cargo test` can check them without the C sources. They pass on macOS, on Linux, and in the wasm build running in Node.

## What the binary knew that the source didn't

The repo also contains the shipped files: `flyby2_s.scr` and the two standalone builds. Reading their headers turned up things the source alone doesn't tell you.

**The show is the same every time.** The source calls `srand(time(NULL))`, so you'd expect a different show on every launch. But the shipped `.scr` is a 64-bit build linked against Microsoft's Universal CRT, which keeps `rand()` state per thread. The seed runs on the window thread. Every `rand()` call runs on a worker thread, which starts at the default state of 1. So the real screensaver has played the same sequence of jets and manoeuvres on every PC since it shipped. The port defaults to seed 1 too.

{{< figure src="/img/flyby/rand-threads.svg" class="wide" alt="Diagram: srand(time) runs on the window thread. A worker thread is created, its rand state starts at 1, and all rand calls happen there" caption="The clock seed lands on a thread that never asks for a random number." >}}

**Half the compass.** The camera's direction is `rand()%0x10000`, in an angle format where 0x10000 is a full circle. Microsoft's `rand()` tops out at 32767, so the camera only ever stands on one half of the airfield. The port does the same.

**White smoke from a NaN.** In the standalone app's smoke code, a colour test divides zero by zero, casts the result to an integer, and adds it to every smoke colour. On x64 that cast gives `0x80000000`. On a shaded ribbon, segments whose lighting term comes out odd turn pure white. To reproduce it, the reference harness had to be built as x86-64 and run under Rosetta, since Apple silicon converts NaN differently.

**Running out of memory on purpose.** Blue Impulse draws into three fixed 128 KiB scratch buffers. When a frame has too much smoke, the original silently drops polygons. The port counts bytes against the same budget, using the struct sizes of a 64-bit MSVC build, and drops the same polygons.

{{< figure src="/img/flyby/ribbon.jpg" class="wide" alt="A Su-27 pulling out of a loop, trailing a grey smoke ribbon with a white segment near the bottom" caption="Ribbon smoke from the original renderer. The trail is one node per frame, capped at 1,000, so how long it lasts depends on your frame rate. That's in the original too." >}}

In my 2025 post I wrote that you should keep an old program's magic numbers because they define how it feels. That was half right. You keep the bugs too, or you're writing a cover version.

An hour later the standalone app was ported as well, in both its software build and its OpenGL build, along with the T key's separate renderer. That one re-renders the scene with per-pixel lighting into a 640×480 TIFF. Every TIFF compared was byte-identical. I asked what the standalone app actually added over the screensaver, and the answer was "not much": the TIFF key, four smoke styles and a speed-up argument. So those became options in one app.

## Then I asked for a game engine

With a reference that couldn't drift, I asked for the opposite of "no enhancements":

> we are working on enhancing the flyby engine. i want to modernize this codebase and make it into a real game engine + simulator. implement a menu system ... make it look nice! make it look like half life source engine UI.

The rule that made this safe was a split into two layers. The port in `src/impulse/`, `src/aurora/` and `src/flyby.rs` is frozen, and its golden tests guard it. Everything new goes in `src/engine/`, `src/sim/`, `src/gpu/`, `src/audio/` and `src/ui/`. The engine can read the port's state and borrow its models and drawing code, but Classic mode with default settings must still produce the shipped screensaver's frames.

The menu is drawn by a software UI painter in the style of Valve's VGUI, in a Tahoma stand-in from Wine. Every setting is a console variable, keys are bindable, and the developer console has completion.

{{< figure src="/img/flyby/menu.jpg" class="wide" alt="FLYBY2's main menu in a Half-Life 2 style: a large FLYBY² title and menu items Start Flight, Air Show, Free Flight, New Flight, Options, Developer Console and Render TIFF Snapshot, over a Su-27 climbing through clouds" caption="The main menu runs over the live show. The status line says it all: Classic show, seed 1." >}}

{{< figure src="/img/flyby/options.jpg" class="wide" alt="The Options dialog on the Effects tab with colour grading, bloom, depth of field, filmic tone mapping, motion blur, shadows, mountains and a clouds slider" caption="Options, Effects tab. Everything here is a cvar you can also set from the console or the URL." >}}

The new GPU renderer uses wgpu, so it runs on WebGPU or WebGL2 in the browser and Metal, Vulkan or DX12 natively. It builds its triangles from the same models and poses as the port, and a unit test checks that its camera puts a given point on the same pixel as the original projection. Everything else is new: a depth buffer, MSAA, smooth shading, fog, clouds, cascaded shadow maps, bloom, ACES tone mapping, depth of field that autofocuses on the jet, and motion blur that keeps the jet sharp.

{{< figure src="/img/flyby/two-renderers.jpg" class="wide" alt="The same moment rendered twice: on the left, the original software renderer with a dark Su-27 on flat blue; on the right, the GPU renderer with the same pose against clouds" caption="Seed 1, twelve seconds in, both renderers. Same jet, same pose, same camera. R switches between them." >}}

## Air shows and free flight

Classic mode is one jet on rails. The simulator adds a real flight model, stepped at 120 Hz no matter what the frame rate is. It has lift with stall, drag, thrust that falls off with altitude, engine spool lag, and a fly-by-wire pitch law. AI pilots fly formation displays from a small text format:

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

There are 13 of these, from a plain loop to a four-point roll. In free flight you fly, with a keyboard or a gamepad, and the HUD shows speed, altitude, throttle, g and angle of attack. Past 5 km the ground rises into mountains, and the HUD calls PULL UP if your flight path meets one within eight seconds. You can drop a `.glb` model on the page and it replaces one of the jets.

{{< figure src="/img/flyby/airshow.jpg" class="wide" alt="Three white and blue T-4 jets of a display team in close formation over the runway, with the background softly out of focus" caption="Air show mode. A three-ship formation with the background out of focus, because the depth of field locks onto the lead jet." >}}

{{< figure src="/img/flyby/flight.jpg" class="wide" alt="Chase view of a jet flying over olive fields toward mountains, with a HUD showing 684 km/h, altitude 346 m, throttle 70%, 1.0 g and angle of attack 3" caption="Free flight, chase camera." >}}

## 120 fps, or keep going

All of that made it slow. On my M3 Pro at Retina resolution it ran at 53 fps natively and 64 in Chrome, with half the frames late. My prompt was short:

> work on improving the performance. establish basline fps. profile and identify bottleneck. target 120fps. do not stop until achieved

{{< figure src="/img/flyby/fps.svg" class="wide" alt="Bar chart: native window from 53 to 220 fps, native full screen from about 53 to 347 fps, Chrome WebGPU from 64.5 fps with half the frames late to 120 fps with none late" caption="Same machine, same scene, about 35 minutes apart." >}}

The profile was clear. Of a 19 ms frame, about 17 ms was depth of field and bloom. The blur read up to 180 texels per pixel at full Retina resolution. The fix ran depth of field at half resolution and bloom at quarter resolution, added a small pre-pass that finds the largest blur near each tile so sampling can stop early, and upsampled with depth taken into account so the in-focus jet keeps hard edges. The first version of that upsample left a dark halo around the jet, and it took another pass to get rid of it.

## Where it ended up

Three days and 45 commits after "delete all of the current code", the repo has about 26,000 lines of Rust and WGSL. Roughly 12,000 are the port and 14,000 are the engine. It runs in the browser, as a native app on macOS, Linux and Windows, and as a real Windows screensaver if you rename the binary to `flyby2.scr`. It gives each monitor its own show.

What I'd tell myself a year ago:

- **Get an oracle before you write code.** Three ports failed because "accurate" was a feeling. The fourth worked because "accurate" was a byte comparison the agent could run 105 times.
- **Port the binary, not the source.** The thread-local `rand()` and the NaN smoke only show up when you look at what actually shipped.
- **Freeze the port, then build on top.** Golden tests let the engine pile on shadows and flight models without the screensaver drifting.
- **"Ship the vibe first" was wrong for this.** It's fine for a toy. For a port, the vibe is the last 5%, and you can't get there by guessing.

Play it at **[flyby.archit.xyz](https://flyby.archit.xyz/)**. Esc opens the menu, F3 cycles between Classic, Air Show and Free Flight, V changes the camera, and the backtick key opens the console. Add `?gpu=0` to the URL for the original renderer, exactly as it was. The code is at [github.com/arkits/flyby](https://github.com/arkits/flyby), with the parity notes in `docs/PARITY.md`.
