+++
title = "GPU Demo Gallery: 72 Tech Demos in Seventeen Days"
date = "2026-12-11"
author = "Archit"
description = "Porting 72 GPU vendor tech demos from 1997 to 2014 to Rust and WebGPU by reading the original executables, mostly by directing AI agents. What worked, what didn't, and what production taught us."
tags = ["gpu-demo-gallery", "reverse-engineering", "rust", "wgpu", "webgpu", "ai-agents", "retro", "dev-log"]
+++

Graphics card companies used to ship little Windows programs to sell new chips. NVIDIA had a fairy named Dawn, a wolfman with fur and a squid. ATI had a chimp, a car with metallic flake paint and a woman called Ruby who kept getting into spy films. 3dfx had a donut. Matrox had a reef. Most of them no longer run. They want Glide, or Direct3D 8, or a CUDA driver from 2010, or a specific card's extension.

On November 24 I asked Codex to go to NVIDIA's demo page and download everything, oldest first. Then I asked it to pick ten favourites from [soggi.org](https://soggi.org/video-cards/tech-demos.htm). Seventeen days later [the gallery](https://gpu-demo-gallery.pages.dev) has 72 playable ports from 1997 to 2014. They run in the browser on WebGPU, with WebGL2 as a fallback, and natively on macOS and Windows. The code is at [arkits/gpu-demo-gallery](https://github.com/arkits/gpu-demo-gallery): 407 commits and about 490,000 lines of Rust by `wc`.

None of these are recordings or emulators. Each port reads the original demo's models, textures, shaders and audio, and redoes the rendering in Rust with [wgpu](https://wgpu.rs/). Nobody ran the original programs. Everything came from static analysis of the executables.

{{< image src="/img/gpu-demo-gallery/mosaic.jpg" alt="Twelve port screenshots in a grid, from Wizards Tower in 1997 to Human Head" position="center" >}}

*Twelve of the 72, oldest first. Top row: Wizards Tower, Racing, Borg, Donut. Middle: Small Pond, Radeon's Ark, Chameleon, Parhelia Reef. Bottom: Car Paint, Ogre, Clear Sailing, Human Head. Every frame is from the Rust port.*

As with [Road Rash](/posts/road-rash/), I wrote almost none of the code. About 47 Claude Code sessions and 15 Codex sessions did, with a few OpenCode runs and T3 Code handing threads between them. This post covers how that went, which techniques turned out to be the interesting ones, and what broke once real people opened the pages.

## The prompt

After the first few ports the instructions settled into the same four lines. I pasted them into nearly every session:

```
Work on porting Stone Giant Tech Demo
Use npx rea agent. Ensure high accuracy port! 1-to-1 parity
Target native port and web targets in Rust. Deploy to cloudflare pages with content.
Work in the gpu-demos-gallery monorepo. Commit and push to main
```

`rea-agents` is a reverse engineering CLI that wraps Ghidra. `rea decompile-all` on a demo executable gives the agent the whole program as C to read function by function. Every port's `docs/ENGINE.md` is full of addresses like `0x8bf510`, because I asked for a source for every constant. If a number came from the binary, the note gives the address. If the agent guessed, the note marks it `[I]`.

There's a nine-step pipeline in `docs/PORT_PLAN.md`. Unpack without running, decompile, write strict readers, translate the shaders, render stills, add a player, test, package, publish. Each step has a gate. Readers must consume every file to its last byte. naga must accept every shader the demo uses. The WebGPU and WebGL2 builds must match the native build within a mean error of 1.5 out of 255 per pixel.

## The "not recommended" list

On day one the planning session sorted 44 downloaded demos into families and put nine in a "not recommended" table:

| Demo | Why |
|---|---|
| Apollo 11 | Unreal Engine 4, 1.4 GB |
| Stone Giant | Another company's engine |
| Design Garage | Ray tracer on CUDA and OptiX, 937 MB of scenes |
| Supersonic Sled | CUDA, PhysX, Direct3D 11 tessellation |
| Endless City | Tessellation, and the `.npk` contents are scrambled |

All five are in the gallery now, and they were all started on November 29. They're the best part of the project, because none of them could be done by hand-porting shaders. Each one needed a translator.

{{< image src="/img/gpu-demo-gallery/not-recommended.jpg" alt="Apollo 11, Design Garage, Endless City and Supersonic Sled running as ports" position="center" >}}

*Four of the five: Apollo 11, Design Garage, Endless City and Supersonic Sled.*

## Translate the bytecode, don't rewrite the shaders

The early demos were small enough that an agent could read a shader and write the WGSL equivalent. That stops working when a demo ships a thousand compiled shader stages.

**DXBC to WGSL.** Stone Giant is a 2010 BitSquid engine benchmark. Its shader libraries hold compiled Direct3D 11 bytecode for six stages per program. `src/shader/dxbc.rs` parses the chunks, and `src/shader/wgsl.rs` turns each stage into WGSL the first time it's used. Every register becomes a `vec4<f32>`, integer ops become bitcasts, and constant buffers are laid out the way the RDEF chunk says. A test translates all 1,012 stages and validates every one with naga. That translator then went into Apollo 11 with more opcodes: gather4, switch, udiv, bitfield ops, f16 packing, typed UAVs.

{{< image src="/img/gpu-demo-gallery/stone-giant.jpg" alt="The Stone Giant port: a stone giant holding a glowing green crystal in a cave" position="center" >}}

*Stone Giant. All 1,012 shader stages are its own DXBC, translated to WGSL.*

**Tessellation as compute.** WebGPU has no hull or domain shaders. So for Stone Giant, Endless City and Apollo 11 a tessellated draw becomes a chain of compute passes. The vertex shader writes control points to a buffer. The hull shader's control-point and fork phases run per patch and write tessellation factors. Then a WGSL port of Microsoft's reference tessellator generates domain points and triangles in 16.16 fixed point, with fractional-odd partitioning, into an indirect draw. The domain shader runs as an ordinary vertex shader over those points. Apollo 11 uses 12-point PN-AEN patches with multi-phase hull shaders, and that still runs in a browser tab.

{{< image src="/img/gpu-demo-gallery/tessellation.svg" alt="Diagram mapping Direct3D 11's vertex, hull, tessellator and domain stages to three compute passes and an indirect draw" position="center" >}}

*How a Direct3D 11 tessellated draw runs on WebGPU.*

**PTX to WGSL.** Design Garage is NVIDIA's 2010 OptiX car configurator, a path tracer. Its six OptiX programs are compiled into the executable as PTX 1.4, NVIDIA's GPU assembly. `src/ptx.rs` translates them to WGSL one instruction at a time. `_rt_trace` calls a BVH traversal for its ray type. The awkward part is that WGSL has no recursion and Whitted ray tracing is recursive by definition. Each closest-hit program runs as a coroutine instead. It suspends at every `rtTrace`, saves only the registers that a liveness pass finds live, and a frame stack drives the recursion. The CPU side came from the decompile too: the Preetham sky and the sun colour, integrated over a 38-wavelength solar spectrum. The port reproduces the scene files' stored sky values exactly and the sun colour to 2×10⁻⁵. The original's unrolled loop pairs X with the next wavelength's samples, which is a bug. The port keeps it.

**CUDA kernels.** Supersonic Sled's breakable bridge throws debris chips simulated by CUDA kernels. The agent pulled the PTX out of the binary and ported `DebrisDrop_k` and `DebrisUpdate_k` to compute shaders.

**Geometry shaders and stream-out.** Cascades has 29 geometry shaders and a 20,000-particle water system built on stream-out. Both became compute.

None of this was my idea. I asked for "1-to-1 parity" and the agents kept concluding that a translator was cheaper than a thousand hand ports. They were right every time. The translators also carry over: Stone Giant's DXBC work made Apollo 11 possible a day later.

## Answer keys and scrambled files

The most useful thing the planning session found was in the data. Three NVIDIA packages ship the same scenes twice, once as text `.nma` and once as binary `.nmb`. So the binary reader could be tested against the text. Tidepool's 12 position arrays and Chameleon's 165 match the text coordinates within 0.002 units. NVIDIA used one scene format from 2000 to 2010, and every node constructor registers its fields by name, in order, with a typed accessor. That meant the schema could be pulled out of `Squid.exe` mechanically.

Some demos hid their files. Rage Dawning's `.ras` archive scrambles its name tables with a seeded byte cipher and packs files with LZSS. Design Garage's SceniX binary stores every offset XOR one key and every bulk array XOR another byte. Endless City's archive mangles members before zlib. None of these took long once the agent found the decode function in the decompile. Reading code is faster than guessing at ciphertext.

## What the tests didn't catch

The pixel gate checked that the browser builds matched the native build. It said nothing about whether the native build matched the 2003 original. I caught most fidelity bugs by opening the page and posting a screenshot, usually with more capital letters than needed.

"Hair and face are very broken!!" on the ATI Ruby demos. "Look the eyes and the pants!!" on Timbury. "Grand Bleu lighting doesn't look right. Looks too dark." Then, after a round of fixes on Timbury that weren't fixes: "FIX THE NOT FIXED!!!"

That last one is a good story. The agent's next report found the real cause. The port only rotated the eyeballs about their pivot points. Every other part rotated about the wrong point, so glasses arms, leaves and flytrap heads floated away and both movie cameras aimed at nothing. An earlier session had added a made-up "turn the camera toward his head" correction, which hid the bug. Once the pivots were right, the cameras played as animated and the demo's actual story appeared: a beetle lands on a plant, Timbury picks it up, a vine grabs him. The agent also admitted its earlier "the beetle is staged offscreen" explanation was wrong. The original program adds a fixed offset of about 14,600 units to the beetle's path right after loading. That was in the decompile all along.

{{< image src="/img/gpu-demo-gallery/timbury.jpg" alt="The Timbury port: a green beetle on a curled vine under a blue sky, with the demo's menu" position="center" >}}

*Timbury after the pivot fix. The beetle is back on the plant.*

The lesson I keep relearning with agents is that a plausible workaround is worse than a visible bug. It turns a bug I can see into one I can't.

A smaller one I liked: the Ruby engine restarted a chapter's scripts whenever a frame came more than a quarter second after the last. In a browser, deep into a long chapter, one stall made the next frame late, which restarted the scripts, which made the next frame late. Toy Shop ran at 3 fps for 50 seconds after one hiccup. The fix treats a frame up to a second late as "run the scripts for the frames in between without drawing", not as a seek.

{{< image src="/img/gpu-demo-gallery/toy-shop.jpg" alt="The ATI Toy Shop port: a shop front with a neon TOYS sign" position="center" >}}

*Toy Shop, the demo that ran at 3 fps after one stall.*

## The monorepo detour

The first 37 ports each had their own GitHub repo, because I'd said so on day one. By day four the shared crates had drifted. Car Paint's copy of the Sushi engine differed from Pipe Dream's in nine files. So I asked an agent to make "the gpu-demos repo" into a monorepo.

It turned my local `gpu-demos` folder into a git repo and created a new public `arkits/gpu-demos` on GitHub. I meant `gpu-demo-gallery`. My reply was "NO WTFFFFFF". It undid everything, then imported all 37 ports into `gpu-demo-gallery/demos/` with their full history. Another session was still editing the nine 3dfx ports, so it wrote `scripts/absorb.sh`. The script merges a standalone repo's later commits with `-X subtree=demos/NAME/`, moves the folder in, and parks the old `.git` in `_standalone-git`. That's why the early history has six identical commits called "Give the page a body so Cloudflare Web Analytics can be added". Each one was a separate repo once.

The ambiguity was mine. Still, the agent created a public repo and couldn't delete it, because `gh` lacked the scope. I should have pasted the URL.

## Production

On December 2 I added Sentry and PostHog to every page. The ports had passed every local check, including a headless Chrome sweep over all 72 live routes. Real visitors found a different set of bugs within hours. For the next week a scheduled T3 Code task ran twice a day with one instruction: "Check Sentry for error. Investigate and fix all errors. Commit, push to main. Redeploy to Prod."

I asked why none of this was caught before. The honest answer is that every check ran on one desktop Mac in Chrome with plenty of memory, and the visitors had phones, iPads, Firefox and Edge. Here's what they found:

- **wgpu doesn't free GPU buffers when they're dropped on the web.** Garbage collection eventually does, but code that creates a buffer per frame grows until a phone gives up. The logo overlay in all twelve copies of the Ruby engine did this. So did Ogre's menu and Supersonic Sled's HUD, which also made 36 bind groups a frame. Toy Shop allocated 305 MB/s of particle buffers. The agent wrote `tools/audit/leaks.mjs`, which plays a page and measures GPU and wasm memory created per second after loading. Most per-frame allocations are now reuse.
- **Safari can return a short `ArrayBuffer` from `getMappedRange`** on a buffer created mapped. wgpu's `create_buffer_init` then throws "Length out of range of buffer". The shared page code now creates those buffers unmapped on WebKit and fills them with `queue.writeBuffer`.
- **Firefox lets clicks re-enter a stalled wasm call.** When a call takes too long, Firefox offers to stop the page and keeps delivering events. One visitor clicked about 20 times during a stall and every later call failed with "recursive use". Every page now wraps its player so a call made during another returns the last result. The cause is inferred from breadcrumbs. Nobody reproduced it, because Firefox wasn't installed.
- **Rust's allocation failure looks like a crash.** Apollo 11 unpacks 1.16 GB of content inside the page. On low-memory PCs the alloc error handler traps with a bare `unreachable`, which the page showed as "Download failed: unreachable". It's now classed as out of memory and says so in plain words. The packs also stream now. Each file unpacks straight from the xz stream instead of decompressing the whole pack first, which cut Ogre's peak from 1,196 MB to 792.
- **Safari loses its GPU process before it tells you.** `beginRenderPass` throws `InvalidStateError`, and `device.lost` resolves a moment later. The report now waits up to three seconds for the loss before deciding whether the demo or the GPU is at fault.
- **Crawlers lie about their browser.** One claimed to be Chrome 116 but couldn't parse `??=`, and filed a SyntaxError on every site. Errors from engines that fail a syntax probe now go to PostHog as a count, not to Sentry.

Half the work was deciding what counts as a bug. A phone without WebGPU isn't a bug in the demo, but it still deserves a clear message and not a blank canvas. Sentry now files the visitor's-machine failures, like no adapter, dropped connections and out of memory, as warnings, so the errors left are mostly real.

One triage run resolved 49 issues and left a comment on each. In its report it then admitted that the comment on the crawler issue claimed a fix it couldn't confirm it had made. It hadn't. The real fix landed five days later. I'm glad it said so. Resolution comments written by an agent need the same review as its code.

{{< image src="/img/gpu-demo-gallery/commits.svg" alt="Bar chart of commits per day: 81, 69, 87, 42 and 79 in late November, then a few a day in December" position="center" >}}

*Commits per day. Nearly all the porting happened in six days. December is reviews and Sentry fixes.*

## What I'd tell myself on November 24

**Plan with the vendor's executable, not the screenshots.** Every time an agent guessed at a constant, I found the guess later. Every time it cited an address, the number held up.

**Write translators.** DXBC, PTX, `!!VP1.0`, Sushi assembly, Cg: each one paid for itself within the same demo, and most got reused.

**Look at it yourself.** Pixel diffs between my own builds told me the browser was faithful to native. They never told me native was faithful to 2003. Side-by-side screenshots with a YouTube capture of the original did.

**Put telemetry in before launch.** The local checks were green the whole time. Sentry found leaks, Safari quirks and Firefox re-entry in the first afternoon.

**Name things exactly.** "The gpu-demos repo" cost a detour and a stray public repository.

The agents were good at this kind of work. Reading a decompiled UE4 shadow cascade function and matching its texel snapping is tedious, exact work, and nobody does it for a hobby project. That's why hobby ports usually aren't exact. They were less good at noticing when a frame looked wrong, and at admitting a workaround was hiding something. They needed me for that. It's the same split as Road Rash.

## Where it stands

From `docs/PORT_REVIEW.md` as of December 2, plus the week of Sentry fixes after:

- 72 demos from 3dfx, NVIDIA, ATI, Matrox, STMicroelectronics and ELSA, 1997 to 2014, each with a native player and a browser build.
- All 72 routes load in desktop Chrome. Each port's engine notes list what's still different, like Wizards Tower's bats, Racing's split screen, and Apollo 11's VXGI bounce lighting and Blueprint scripting.

Play them at **[gpu-demo-gallery.pages.dev](https://gpu-demo-gallery.pages.dev)**. The code and every port's engine notes are at [github.com/arkits/gpu-demo-gallery](https://github.com/arkits/gpu-demo-gallery).
