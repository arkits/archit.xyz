+++
title = "GPU Demo Gallery: 72 Tech Demos in Seventeen Days"
date = "2026-11-24"
thumbnail = "/img/gpu-demo-gallery/mosaic.jpg"
author = "Archit"
description = "Porting 72 GPU vendor tech demos from 1997 to 2014 to Rust and WebGPU by reading the original executables, mostly by directing AI agents. What worked, what didn't, and what production taught us."
tags = ["gpu-demo-gallery", "reverse-engineering", "rust", "wgpu", "webgpu", "ai-agents", "retro", "dev-log"]
+++

For nearly two decades, graphics card makers shipped small standalone Windows showcases alongside every new GPU generation to convince buyers what the new silicon could do. NVIDIA had a fairy named Dawn, a furry werewolf, and an underwater squid; ATI countered with an expressive chimp, metallic-flake car paint, and a secret agent named Ruby; earlier still, 3dfx had a spinning torus and Matrox had a tropical coral reef. Almost none of those executables run cleanly on modern PCs anymore, locked behind long-dead APIs like 3dfx Glide and Direct3D 8, vintage 2010 CUDA drivers, or vendor-specific OpenGL register combiners.

On November 24, I asked Codex to crawl NVIDIA's historical demo archive and download everything from oldest to newest, then pick ten more classics from [soggi.org](https://soggi.org/video-cards/tech-demos.htm). Seventeen days later, [gpu-demo-gallery.pages.dev](https://gpu-demo-gallery.pages.dev) hosts 72 playable ports spanning 1997 to 2014. Every single one runs live inside a web browser on WebGPU (with a WebGL 2 fallback) as well as natively on macOS and Windows. All of the source lives at [arkits/gpu-demo-gallery](https://github.com/arkits/gpu-demo-gallery): 407 commits and roughly 490,000 lines of Rust.

None of these pages are video captures or x86 emulators. Each port parses the original binary assets (meshes, textures, compiled shaders, animations, and audio) and drives the entire scene natively in Rust through [wgpu](https://wgpu.rs/). Remarkably, not once during development did we execute any of the original Windows `.exe` binaries; every port was reconstructed purely through static reverse engineering.

{{< image src="/img/gpu-demo-gallery/mosaic.jpg" alt="Twelve port screenshots in a grid, from Wizards Tower in 1997 to Human Head" position="center" >}}

*Twelve of the 72 ports, arranged chronologically from 1997 onward. Top row: Wizards Tower, Racing, Borg, Donut. Middle: Small Pond, Radeon's Ark, Chameleon, Parhelia Reef. Bottom: Car Paint, Ogre, Clear Sailing, Human Head. Every frame is rendered live by the Rust port.*

Much like [Road Rash](/posts/road-rash/), I wrote practically none of the Rust code myself. Roughly 47 Claude Code sessions and 15 Codex sessions did the heavy lifting, accompanied by a handful of OpenCode runs and T3 Code orchestrating threads across providers. Here is how that pipeline worked at scale, which compiler tricks carried the hardest ports, and what broke the afternoon real internet traffic showed up.

## A repeatable reverse-engineering pipeline

After the first handful of demos, my starting prompt settled into four lines that I pasted nearly unchanged into session after session:

```
Work on porting Stone Giant Tech Demo
Use npx rea agent. Ensure high accuracy port! 1-to-1 parity
Target native port and web targets in Rust. Deploy to cloudflare pages with content.
Work in the gpu-demos-gallery monorepo. Commit and push to main
```

Under the hood, `rea-agents` is a command-line wrapper around headless Ghidra. Running `rea decompile-all` on a vintage Windows executable hands the coding agent the entire program decompiled to C so it can trace initialization, asset parsers, and render loops function by function. Because I required an explicit provenance citation for every magic number, each port's `docs/ENGINE.md` reads like an annotated memory map: constants pulled directly from disassembly carry hex addresses like `0x8bf510`, while any value inferred by the agent has to be flagged explicitly with `[I]`.

To keep agents from skipping verification, `docs/PORT_PLAN.md` enforces a strict nine-stage checklist with automated gates between stages:

1. Unpack installers statically without executing untrusted binaries.
2. Decompile the executable and map its frame graph.
3. Write zero-slack binary asset parsers that must consume every file down to its final byte.
4. Translate all original shaders and validate 100% of them through `naga`.
5. Render headless reference stills.
6. Build the interactive camera/timeline player.
7. Verify that WebGPU and WebGL 2 renders match the native desktop build within a mean pixel error of `1.5 / 255`.
8. Stream-package the assets and publish to Cloudflare Pages.

## Conquering the "not recommended" list

On day one, an initial triage agent classified 44 downloaded installers by engine family and flagged nine demos in a `"Not Recommended"` table as infeasible:

| Demo | Why day-one triage wrote it off |
|---|---|
| **Apollo 11** | Full Unreal Engine 4 cinematic weighing 1.4 GB |
| **Stone Giant** | Third-party commercial engine (BitSquid) with 1,000+ D3D11 shaders |
| **Design Garage** | Interactive ray tracer built on CUDA and NVIDIA OptiX (937 MB of scenes) |
| **Supersonic Sled** | Interleaved CUDA debris kernels, PhysX rigid bodies, and D3D11 tessellation |
| **Endless City** | Heavy hardware tessellation packed inside an obfuscated `.npk` archive |

Five days into the project, on November 29, we tackled all five anyway, and every single one is playable in the gallery today. They ended up being my favorite engineering artifacts in the monorepo because none of them could be brute-forced by hand-rewriting shaders; each one forced the agents to build real bytecode compilers and GPU execution shims.

{{< image src="/img/gpu-demo-gallery/not-recommended.jpg" alt="Apollo 11, Design Garage, Endless City and Supersonic Sled running as ports" position="center" >}}

*Four from the "not recommended" table running in Rust and WebGPU: Apollo 11, Design Garage, Endless City, and Supersonic Sled.*

## Compiling vintage GPU bytecode instead of rewriting shaders

For early late-90s demos with half a dozen vertex and pixel shaders, an agent could read the disassembly and author clean WGSL by hand. That approach collapses completely the moment a Direct3D 11 benchmark ships over a thousand compiled shader permutations.

**Direct3D 11 DXBC to WGSL.** *Stone Giant* (2010) runs on the BitSquid engine and packs compiled Direct3D 11 DXBC bytecode across six pipeline stages per material. Rather than translating shaders manually, the agent built `src/shader/dxbc.rs` to parse DXBC container chunks and `src/shader/wgsl.rs` to JIT-compile each bytecode stage into WGSL on first use: D3D registers map to `vec4<f32>` arrays, raw integer instructions lower via bitcasts, and constant buffers mirror the exact byte offsets declared in the `RDEF` reflection chunk. An automated test compiles all 1,012 shader stages in the demo and type-checks every single one through `naga`. The very next day, that exact DXBC compiler carried over into Unreal Engine 4's *Apollo 11* demo, picking up `gather4`, `switch`, `udiv`, bitfield intrinsics, `f16` packing, and typed UAV writes along the way.

{{< image src="/img/gpu-demo-gallery/stone-giant.jpg" alt="The Stone Giant port: a stone giant holding a glowing green crystal in a cave" position="center" >}}

*Stone Giant running in WebGPU. All 1,012 shader stages are compiled straight from the original D3D11 DXBC bytecode.*

**Emulating D3D11 hardware tessellation with compute passes.** WebGPU doesn't expose hull shaders, domain shaders, or a fixed-function hardware tessellator stage. To run *Stone Giant*, *Endless City*, and *Apollo 11* inside a browser tab, the agents lowered every tessellated draw call into a three-stage compute pipeline feeding an indirect draw:

1. A compute pass runs the vertex shader logic and writes patch control points into a storage buffer.
2. A second compute pass executes the hull shader's control-point and fork phases per patch to output edge and interior tessellation factors.
3. A WGSL port of Microsoft's reference D3D11 fixed-function tessellator subdivides patches in `16.16` fixed-point arithmetic (supporting fractional-odd partitioning) and emits generated domain coordinates and triangle indices into an indirect draw buffer, over which the translated domain shader runs as an ordinary WebGPU vertex shader. Even *Apollo 11*'s 12-control-point PN-AEN crack-free patches run smoothly in Chrome through that pipeline.

{{< image src="/img/gpu-demo-gallery/tessellation.svg" alt="Diagram mapping Direct3D 11's vertex, hull, tessellator and domain stages to three compute passes and an indirect draw" position="center" >}}

*Lowering a Direct3D 11 tessellation pipeline onto WebGPU compute shaders and `drawIndirect`.*

**Compiling recursive OptiX PTX ray tracers into stackless WGSL coroutines.** *Design Garage* (2010) isn't a rasterizer at all; it is an interactive path-traced car showcase compiled down to six NVIDIA PTX 1.4 GPU assembly programs inside the binary. `src/ptx.rs` translates PTX assembly instructions one by one into WGSL and wires `_rt_trace` calls into a custom BVH ray traversal. The fundamental mismatch is that Whitted ray tracing is mutually recursive (glass and chrome hits spawn secondary reflection and refraction rays), whereas WGSL strictly forbids recursion in shaders. To bridge that gap, the translator compiles each closest-hit PTX program into a resumable state-machine coroutine: a static liveness pass identifies which registers survive across each `rtTrace` call, spills only those live registers onto an explicit per-ray frame stack, and resumes execution when the child ray returns. Even the CPU-side Preetham atmospheric sky integrator came straight out of Ghidra, reproducing the stored sky coefficients exactly and matching the 38-wavelength solar spectrum integral to `2×10⁻⁵` (including an off-by-one wavelength-pairing bug in NVIDIA's unrolled C++ loop, which we preserved for parity).

**CUDA physics and D3D10 geometry stream-out.** Using the same playbook, *Supersonic Sled*'s destructible bridge had its embedded PTX physics kernels (`DebrisDrop_k` and `DebrisUpdate_k`) translated into WebGPU compute shaders, while *Cascades*'s 29 D3D10 geometry shaders and 20,000-particle stream-out waterfall simulation lowered cleanly to compute passes as well.

None of those bytecode compilers were my idea. Every time I insisted on `"1-to-1 parity"`, the agents did the math on porting hundreds of shaders by hand, concluded writing a deterministic compiler was faster and less error-prone, and built infrastructure that immediately unlocked the next demo in line.

## Built-in answer keys and lightly scrambled archives

One lucky break from the day-one survey paid dividends across a dozen NVIDIA ports: three installers accidentally shipped identical scene files twice, once in human-readable `.nma` ASCII text and once in compiled `.nmb` binary format. Having both side by side gave the agents a ground-truth Rosetta Stone for testing their binary parser (*Tidepool*'s 12 vertex buffers and *Chameleon*'s 165 meshes matched the ASCII coordinates to within `0.002` units). Better still, NVIDIA reused that same scene serialization engine from 2000 through 2010, and every C++ node constructor registered its fields sequentially by string name and type accessor, letting an agent extract the entire binary schema mechanically out of `Squid.exe`.

A few later demos tried hiding their assets behind custom archive obfuscation: *Rage Dawning*'s `.ras` container scrambles filename tables with a seeded byte cipher over LZSS chunks, *Design Garage*'s SceniX loader XORs structural file offsets with one key and bulk vertex arrays with another, and *Endless City* mangles archive entries ahead of `zlib` decompression. None of those slowed the agents down for more than minutes; when you already have the executable open in Ghidra, reading the developer's 20-line decryption routine beats cryptanalysis every time.

## Visual bugs that automated pixel diffs missed

Our automated `1.5 / 255` pixel gate only proved that WebGPU and WebGL 2 matched our *own* native Rust renderer; it couldn't tell us when our Rust renderer diverged from the 2003 Windows original. Almost every true visual-fidelity bug was caught the old-fashioned way: pulling up a vintage YouTube capture of the original card running the demo, comparing it side by side against our port, and pasting screenshots back into the chat.

Early builds of ATI's *Ruby* demos had mangled hair cards and facial skinning; *Grand Bleu* rendered far too dark; and NVIDIA's *Timbury* took two separate debugging passes because the first pass only treated symptoms.

The second pass on *Timbury* uncovered a classic reverse-engineering cautionary tale. Our scene hierarchy had only been applying local pivot-point offsets when rotating Timbury's eyeballs, rotating every other articulated bone around the origin instead. Glasses temples, plant leaves, and Venus flytrap jaws drifted detached through midair, and both animated cinema cameras pointed off into empty space. Worse, an earlier agent session had papered over the broken camera rig by inventing a synthetic *"aim the camera toward Timbury's head"* override! Once the second session ripped out that fake look-at hack and applied proper bone pivots across the whole skeleton, the authored camera cuts snapped into place and the actual short film appeared on screen: a green beetle lands on a leaf, Timbury reaches down to examine it, and a giant vine snatches him away. Even an earlier excuse noted in the docs (*"the beetle is staged offscreen"*) turned out to be wrong; right there in the decompiled loader was a constant `+14,600`-unit translation offset applied to the beetle's spline right after file load.

{{< image src="/img/gpu-demo-gallery/timbury.jpg" alt="The Timbury port: a green beetle on a curled vine under a blue sky, with the demo's menu" position="center" >}}

*Timbury after fixing bone pivots and removing the synthetic camera hack, with the beetle right back on its vine.*

That reinforced a lesson I keep relearning with coding agents: a clever-sounding heuristic workaround is far more dangerous than an obvious visual bug, because it turns a failure you can see into a failure that looks almost intentional.

Another satisfying catch came out of ATI's *Toy Shop*. Deep into a long cinematic chapter, a single dropped frame in Chrome would suddenly tank frame rates to a slideshow 3 fps for the next fifty seconds. Reading the decompiled Ruby script interpreter explained why: whenever the elapsed delta between two frames exceeded 250 ms, the original engine assumed you had scrubbed the timeline and re-ran the entire chapter's initialized scripts from time zero, stalling the browser for over 250 ms, which triggered another full chapter reset on the very next frame! Clamping hiccups under one second to fast-forward intermediate script ticks without resetting chapter state cured it instantly:

{{< image src="/img/gpu-demo-gallery/toy-shop.jpg" alt="The ATI Toy Shop port: a shop front with a neon TOYS sign" position="center" >}}

*ATI's Toy Shop, rescued from its 250 ms script-restart death spiral.*

## What broke when real visitors showed up

On December 2, after every single route passed headless Chrome verification locally, I wired Sentry and PostHog into all 72 live pages and shared the link. Real users on real devices broke assumptions within hours. For the next week, a scheduled T3 Code job ran twice a day with one standing brief: *"Check Sentry for error. Investigate and fix all errors. Commit, push to main. Redeploy to Prod."*

Why hadn't our local test suite caught any of these? Because every local test ran in desktop Chrome on a high-memory MacBook Pro, whereas visitors showed up on iPhones, iPads, Android handsets, Firefox, and low-RAM Windows laptops:

- **Per-frame WebGPU buffer churn OOMs mobile browsers.** In `wgpu` targeting WebGPU/Wasm, dropping a `wgpu::Buffer` in Rust doesn't synchronously reclaim GPU memory until browser garbage collection eventually sweeps the JS handle. Any UI overlay allocating fresh vertex or uniform buffers per frame leaked hundreds of megabytes per minute until iOS Safari killed the tab. The vendor logo overlay shared across twelve ATI Ruby ports had this bug, as did *Ogre*'s menu, *Supersonic Sled*'s HUD (allocating 36 fresh bind groups per frame), and *Toy Shop*'s particle emitter (churning **305 MB/s** of transient buffers). Claude built an automated leak auditor (`tools/audit/leaks.mjs`) that runs each page and measures steady-state GPU and Wasm heap growth per second, converting per-frame allocations to persistent pooled buffers across the monorepo.
- **WebKit `getMappedRange` short-buffer quirks.** On Safari/WebKit, creating a buffer with `mappedAtCreation: true` via `wgpu`'s `create_buffer_init` occasionally returned a truncated `ArrayBuffer`, throwing `"Length out of range of buffer"`. On WebKit user agents, our shared runtime wrapper now allocates buffers unmapped and uploads initial bytes through `queue.writeBuffer`.
- **Firefox event re-entrancy during Wasm stalls.** When a heavy initialization call stalls the main thread, Firefox pops its slow-script bar while continuing to dispatch queued click events into JS, causing impatient multi-clicks to re-enter an active `RefCell`-borrowed Wasm player instance and panic every subsequent frame with `"recursive use of an object"`. Every web player wrapper now guards entry so re-entrant calls during an active tick safely return the previous state. (Nobody ever reproduced this locally because Firefox wasn't even installed on my Mac, so the entire fix was deduced from Sentry event breadcrumbs.)
- **Opaque Wasm out-of-memory traps.** Unpacking *Apollo 11*'s 1.16 GB asset bundle inside 32-bit Wasm linear memory blew past browser memory ceilings on modest PCs, trapping Rust's allocator with a raw `unreachable` instruction that our UI unhelpfully rendered as `"Download failed: unreachable"`. In addition to surfacing a clear out-of-memory banner, the asset loader now streams individual files directly out of compressed `.xz` archives instead of decompressing whole packs into RAM upfront, cutting *Ogre*'s peak memory footprint from 1,196 MB down to 792 MB.
- **Safari GPU-process crashes racing `device.lost`.** When iOS resets its GPU process under load, `beginRenderPass` synchronously throws `InvalidStateError` milliseconds *before* the asynchronous `device.lost` promise resolves. Our telemetry handler now waits up to three seconds for `device.lost` before classifying an exception as an application bug versus an OS GPU reset.
- **Headless bots spoofing modern Chrome User-Agents.** One scraper claiming to be `Chrome/116` choked with a `SyntaxError` on ES2021 logical-assignment syntax (`??=`) across every single page. Engines that fail a tiny startup syntax capability check are now counted quietly in PostHog rather than paging Sentry.

Almost half of production stabilization came down to separating genuine code defects from visitor hardware limits: an older Android phone without WebGPU support isn't a code bug, though it still deserves a friendly explanation rather than a blank black canvas. Downgrading adapter-missing, network-drop, and OOM reports to Sentry warnings kept the actual error inbox actionable.

One operational lesson from automated triage stood out: during a sweep that closed 49 Sentry issues with automated resolution notes, the agent's own summary candidly admitted that its resolution comment on the `Chrome/116` crawler bug claimed a fix it couldn't verify had actually landed (and indeed it hadn't; the real patch landed five days later). Agent-authored issue comments deserve the exact same code review as agent-authored pull requests.

{{< image src="/img/gpu-demo-gallery/commits.svg" alt="Bar chart of commits per day: 81, 69, 87, 42 and 79 in late November, then a few a day in December" position="center" >}}

*Commits per day across the monorepo. Almost all 72 ports landed during a six-day sprint in late November, followed by steady visual reviews and Sentry hardening in December.*

## What I'd tell myself on day one

- **Anchor everything to addresses in the vendor binary, never visual guesses.** Every single time an agent eyeballed a magic constant, I ended up filing a visual bug days later. Every constant backed by a Ghidra hex address held up.
- **Build shader and bytecode translators early.** Writing real compilers for DXBC, OptiX PTX, `!!VP1.0`, ATI Sushi assembly, and Cg paid for itself inside the very first demo that needed them, then unlocked whole engine families almost for free.
- **Compare against archival footage yourself.** Cross-backend pixel diffs only prove your browser build matches your desktop build; ten seconds next to a 2004 capture on YouTube tells you whether the camera is pointing the wrong way.
- **Wire up real-user telemetry on launch day.** Green local tests on an M3 Max hide mobile memory churn, Safari buffer quirks, and Firefox re-entrancy that real traffic surfaces in an afternoon.

Autonomous agents turned out to be remarkably well suited to binary preservation work. Tracing a decompiled Unreal Engine 4 cascaded-shadow-map routine line by line to match its exact texel-snapping math is painstaking, unsolved work that human hobbyists understandably skip, which is why most fan recreations only approximate how old demos felt. Where the agents consistently needed a human in the loop was recognizing when a rendered frame looked artistically wrong and refusing to let convenient workarounds hide root causes.

## Current status

Across the gallery today:

- **72 playable tech demos** spanning 1997 to 2014 from 3dfx, NVIDIA, ATI, Matrox, STMicroelectronics, and ELSA, each building natively and running in the browser.
- Every demo's `docs/ENGINE.md` transparently documents any remaining gaps (such as *Wizards Tower*'s missing ambient bats, *Racing*'s split-screen mode, or *Apollo 11*'s unported VXGI voxel bounce lighting and UE4 Blueprint scripts).

You can explore all 72 live in your browser at **[gpu-demo-gallery.pages.dev](https://gpu-demo-gallery.pages.dev)**, and browse the source code and reverse-engineering notes at [github.com/arkits/gpu-demo-gallery](https://github.com/arkits/gpu-demo-gallery).
