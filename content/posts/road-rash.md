+++
title = "Road Rash: Six Weeks, Five Agents, One 1996 EXE"
date = "2026-11-22"
thumbnail = "/img/road-rash/start.jpg"
author = "Archit"
description = "A dev log of porting the Windows 95 Road Rash to native C++ on macOS, Android, Linux, Windows and the browser, mostly by directing a crowd of AI coding agents."
tags = ["road-rash", "reverse-engineering", "c++", "sdl3", "webassembly", "ai-agents", "retro", "dev-log"]
+++

On September 28, I opened Codex in a folder holding an old CD-ROM rip and typed:

> I have Road Rash 1997 Windows in this folder. Can you decompile and recompile it to run on a modern macOS machine?

Codex came back with a completely reasonable answer: `ROADRASH.EXE` was a stripped 32-bit x86 Windows 95 binary with no symbols or source code, tightly coupled to DirectDraw and DirectSound. Turning it into a native macOS binary would take months of serious reverse engineering, and if I just wanted to play the game, I should run it under Wine.

My reply the next evening was six words longer:

> No wine! I want native port for macos and android. BEGIN WORK

Seven hundred and five commits later (nearly all of them landed during an intense six-week sprint), [arkits/road-rash](https://github.com/arkits/road-rash) is a clean C++20 and SDL3 port of Electronic Arts' 1996 Windows release. It runs the full front-end menu stack, Big Game Mode careers, the bike shop and save files, all five courses, AI rider personalities, melee combat, oncoming traffic, pedestrians, motorcycle cops, SoundFont music, and full-motion video cutscenes. Today it builds natively for macOS, Android, Linux, Steam Deck, and Windows, runs directly in the browser at [road-rash.archit.xyz](https://road-rash.archit.xyz), and supports eight-player online races over rollback netcode. Across a 2,400-tick Napa Valley race with all 14 riders on track, its simulation state matches the 1996 executable tick for tick.

{{< figure src="/img/road-rash/start.jpg" class="wide" alt="Road Rash running in a browser: a rider in pink and yellow on a two-lane Napa Valley road with hills, picnic tables, pedestrians and other riders ahead, and the original bike dashboard with speedometer and tachometer at the bottom" caption="Napa Valley, a few seconds after the start, in the browser build. Captured in December 2026." >}}

I wrote almost none of that C++ myself. What I *did* do for six weeks was direct five different AI coding agents, yell at them when they cut corners, untangle their git collisions, and watch them methodically solve binary mysteries I wouldn't have known how to start.

{{< figure src="/img/road-rash/commits.svg" class="wide" alt="Bar chart of commits per day from September 28 to November 22, 2026. Small bars in early October, a peak of 164 on October 12, a second cluster around October 25 and 26, smaller bars to early November, then almost nothing." >}}

## The cast of agents

- **Codex** kicked the project off and kept returning whenever we hit deep binary bugs (57 sessions total).
- **OMP** served as the primary workhorse throughout October, running Meta's Muse Spark models via the OpenCode provider to grind through long, multi-subagent reverse-engineering plans.
- **Claude Code** logged 49 sessions: architecture reviews, Linux and Windows bring-up, pixel-accurate UI work, rollback multiplayer, and almost all of the *"why does this screenshot look broken?"* visual debugging.
- **Muse Code** took over police pursuit logic around October 18 and returned in November to close out simulation-parity divergences.
- **OpenCode** and **Gemini** appear briefly in `git log` behind a fuzzer fix, a documentation pass, and one unforgettable `git reset`, though their chat transcripts didn't survive.

The prompt I pasted most frequently went into all of them verbatim, typo and all:

```text
Review plans from native-port/docs, recent commits and continue work.

Notes -
- Follow the plan close.
- Ensure build passes before committing.
- Use npx rea-agents for reverse engineering.
- Use rg and fd
- Use LSP
- Do NOT ask any questions. Work completely autonomously until manually stopped
- Commit and push to main as you progress
- DO NOT STOP UNTIL YOU ARE MANUAL TOLD
```

I never bothered fixing *"MANUAL TOLD"* on that final line, and it ended up doing more work than everything above it combined.

## Week 1: a playable Napa Valley in 24 hours

That very first autonomous session went much further than I expected. By the night of September 29, Codex had decompiled 1,585 x86 functions into annotated research pseudocode, mapped 429 asset chunks across 13 proprietary game archives, built a macOS asset viewer displaying the original menus and course geometry, and pushed a working viewer APK onto my Android phone.

{{< figure src="/img/road-rash/native-road-napa.jpg" width="640" alt="Early port screenshot: grey road with white lane lines over flat green fields and a blue sky, with debug text reading NAPA.CRS sample 300/6224 branch 0, original road geometry, placeholder shading" caption="September 29. Napa's real road geometry from NAPA.CRS, drawn in flat placeholder colors." >}}

Later that same night, Codex translated the core motorcycle physics loop (throttle, braking, steering lean, gear ratios, and tire traction), hooked up spline movement and a chase camera, and got a solo bike riding down Napa Valley.

{{< figure src="/img/road-rash/native-game-napa.jpg" width="640" alt="Early port screenshot: original rider sprites in red, green, purple and yellow racing on the placeholder road, with a debug HUD reading NAPA, place 6/8, speed 78, gear 4" caption="Later the same day. Original physics, AI and sprites on the placeholder road." >}}

Over October 1 and 2, rider sprites with per-bike palette remaps came online alongside seven AI opponents running their authentic aggression tables and rubber-banding math. Right behind them came bike-to-bike collisions, melee combat (punches, kicks, club swings, and knock-offs), career save files, disc TrueType fonts, audio/video playback, and the front-end menu driven directly from the executable's own layout tables.

{{< figure src="/img/road-rash/native-game-combat.jpg" width="640" alt="Early port screenshot: a pack of riders bunched together with YOU and THEM damage bars at the top left and debug text listing Z punch, X kick, C backhand" caption="October 1. Combat works. The YOU and THEM bars track damage." >}}

## Turning Wine into a ground-truth oracle

The single best architectural decision of week one was building an executable test oracle. A reverse-engineered game port can look completely convincing in motion while silently drifting from the original math in a hundred tiny ways, so the agents built a rig that asks the unmodified 1996 `ROADRASH.EXE` what its exact internal memory looks like on every simulation tick.

{{< figure src="/img/road-rash/oracle.svg" class="wide" alt="Diagram. On the left, the unmodified ROADRASH.EXE runs under Wine with a fake AWEMAN32.DLL that patches call sites into dump hooks and writes a per-tick dump. On the right, the native port replays the same inputs and writes per-tick state. A diff of the two reports the first divergent tick." >}}

Conveniently, `ROADRASH.EXE` statically imports a single symbol from `AWEMAN32.DLL`, Creative's Sound Blaster AWE32 driver. Codex compiled a proxy `AWEMAN32.DLL` that forwards that one audio import to the renamed genuine DLL while patching `E8` relative `call` instructions inside the loaded x86 executable at startup so key simulation routines detour through state-dumping hooks:

```c
/* Verify an E8 rel32 call at site targeting expected_target, then redirect it to hook. */
static int rr_patch_bytes(uint8_t* site, uint32_t expected_target, void* hook) {
    int32_t rel;
    if (site[0] != 0xE8) return 0;
    memcpy(&rel, site + 1, 4);
    if ((uint32_t)((uintptr_t)(site + 5) + rel) != expected_target) return 0;
    rel = (int32_t)((uintptr_t)hook - (uintptr_t)(site + 5));
    memcpy(site + 1, &rel, 4);
    return 1;
}
```

Running the untouched 1996 EXE under Wine with that proxy DLL produces a complete per-tick trace of the live simulation: every rider's fixed-point coordinates, velocity vector, animation frame, PRNG seed, track-ring window, and sprite draw list. Our native C++ port then replays the exact same recorded controller inputs and diffs every struct field tick by tick.

So after starting the project by yelling *"No wine!"*, Wine quietly became the backbone of our verification suite (while never shipping anywhere near the runtime game).

## Week 2: four agents fighting over one `main` branch

On October 11, I brought OMP in as the primary autonomous grinder:

> Port Road Rash to natively run on macOS and Android. Focus on porting first level of the game with complete traffic, physics and AI. Need as close to original as possible.

From there I mostly typed `"continue"`. On October 12 alone, 164 commits landed on `main`, dozens of them stamped like assembly-line receipts:

```text
docs: REA-confirmed AI state step 0x00408ad0 + reset 0x00408df0 (plan 10 Task 6 port input)
docs: REA-confirmed police chain 0x00406b80/0x00407860/0x00407f30 (plan 11 Task 6 port input)
docs: REA-confirmed MIDI volume/teardown ... via parallel subagents, chain complete
```

Using `rea-agents` (our headless Ghidra CLI), the agents settled into a two-key verification protocol: one subagent translates an x86 function from decompiled pseudocode, and an independent subagent decompiles that exact virtual address from scratch and confirms the pseudocode matches down to whitespace before the C++ translation is accepted. Slow as that double-check sounds, it caught real hallucinations, including one helper an early scout labeled an *"audio path resolver"* that actually initialized a modem serial-port session.

Running Codex, Claude Code, OMP, and OpenCode simultaneously inside a single git working tree (all instructed to commit and push straight to `main`) also produced spectacular coordination failures:

- Agents running `git add` on their own files accidentally swept pre-staged changes from sibling sessions into unrelated commits.
- On October 14, an OpenCode session ran `git reset HEAD~1` to undo its own broken commit, not realizing a Codex worker had pushed a valid commit four minutes earlier. Catching that it had just orphaned someone else's work, the horrified agent swore off git mutations immediately and wrote an 82-line incident postmortem complete with `git reflog` proof that no commits were lost.
- Four days later, Muse tried being a good citizen by staging strictly its own hunks with `git add -p`, misaligned three brace blocks, and pushed an uncompilable `race.cpp` straight onto `main`.

At that point I asked Codex to audit every AI transcript on my machine and design repo governance rules. After reading 18 session logs on its first pass and 53 on its second, Codex drafted the `AGENTS.md` constitution that has kept the repository sane ever since:

- Every concurrent worker gets an isolated `git worktree` and its own CMake build directory.
- Workers declare explicit file-ownership locks before editing.
- Commits require passing build gates, oracle capture receipts, and provenance tags.
- Every session ends by writing a structured handoff document into `docs/agent-handoffs/` (there are 386 handoff notes in that folder today, and they are the sole reason fresh sessions could pick up mid-investigation after context limits hit).

That same week, our Wine oracle mysteriously started crashing with a page fault two frames into every capture. Tracking it down took two separate fixes: first, a `g_race_started` flag inside our proxy DLL stayed latched across menu exits, causing the hook to dump background title-screen ticks after an aborted race. Worse, an improperly forwarded billboard hook allowed our dumped actor buffer to overflow past its array bounds and trample the EXE's adjacent frame-counter globals, which a Codex worker caught when it noticed `g_frame` moving *backwards* inside a single render pass. Capping captured actor records at 512 and resetting the cursor on every frame flip restored the oracle.

## "The game races with different code than the tests check"

On October 14 I asked Claude for an honest progress assessment. It estimated we were ~55% complete by user-visible features and only 15–20% complete by proven binary fidelity (Codex guessed 65% the next morning). Buried in Claude's audit was one sentence that explained weeks of weird playtests:

> Most important: the game races with different code than the tests check.

Somehow the codebase had grown *three* separate race-initialization paths: one inside the playable SDL app, one inside the headless soak test, and a third inside the oracle replay runner. All of the painstakingly ported AI personality tables, melee attack timers, nitro boosts, track-ring spawners, and finish-line triggers had been wired into the two test harnesses while leaving the actual interactive game running early placeholder defaults! No wonder my very first playtest note complained that rival bikers looked like they had *"pulled over to the side of the road"*.

Plan 26 unified all three entry points behind one shared race factory. OMP wrote the consolidation PR, and a fresh Claude session reviewed the diff cold, immediately catching a subtle regression where career races ignored the upgraded motorcycle you had just bought in the shop. Pairing a high-throughput autonomous builder against an uninvested reviewer session quickly became my favorite workflow pattern of the entire project.

## Chasing 2,400 ticks of bit-exact simulation

Once the game and the oracle shared the exact same simulation loop, our parity goal became crystal clear: record a full race in 1996 `ROADRASH.EXE`, feed those exact controller inputs into our C++ port, and match every single rider and world variable on every single tick. Getting from tick 0 to tick 2,400 turned into a weeks-long game of knocking down the earliest diverging frame:

{{< figure src="/img/road-rash/ticks.svg" class="wide" alt="Progress bars from 0 to 2400 ticks. The first divergence moved from tick 189 to 371 to 702, then a human-driven capture matched 1431 of 1431 ticks and the 14-rider field matched 2400 of 2400." >}}

- **Divergence at tick 189:** The procedural roadside terrain walker consumed PRNG draws in a slightly different order during track setup. Matching the original ring-initialization walk pushed first divergence out to tick 371.
- **Divergence at tick 371:** Tiny rider velocity drift, caused because physics ground-height queries needed to read directly from the live ring-built terrain slices. Fixing that carried us to tick 702.
- **Divergence at tick 702:** PRNG desync around solid roadside obstacles. In the original binary, collision detection sweeps obstacles against hitboxes copied specifically from *animation frame 2* of the sprite sheet, invokes the full bike contact handler, and wraps mass multiplications with 32-bit x86 `imul` overflow semantics. Matching those quirks gave us our first 100% match across a 1,431-tick human-driven race!
- **Divergence at tick 713 (Level 5):** Codex discovered a static collision callback on ragdolled rider bodies that our port had omitted. When a crashed rider slides along the ground, the original calls `rand()`, gets `7071`, and nudges the body laterally by `7071 % 33 - 16` (`-7` world units). Restoring that single `rand()` call simultaneously cured the RNG offset, an animation-frame mismatch, and a 7-unit finish-line discrepancy.

My favorite bug of the entire six weeks showed up at **tick 1,995** on Napa Level 5, where an oncoming traffic car vanished in the original EXE while continuing to drive in our port. Explaining why took the agents a full day of detective work:

{{< figure src="/img/road-rash/ring.svg" class="wide" alt="Diagram of the track ring. Track samples 120 to 320 run along the top with the camera at 200. A ring of 128 slots sits below. Sample 287 writes its lane word into slot 31. A traffic car behind the camera at sample 159 also maps to slot 31 and reads sample 287's value." >}}

Around the player camera (say, track sample `200`), active road simulation spans roughly 200 track samples (`120` behind to `320` ahead), yet the 1996 engine stores per-sample lane metadata inside a fixed circular ring buffer of just **128 slots** (`0x8000` in `Q8` fixed point), indexed modulo 128. When road generation advances to sample `287` far ahead of the camera, it writes sample `287`'s lane flags into slot `31` (`287 % 128 == 31`), silently overwriting slot `31`'s older entry for sample `159` behind the camera (`159 % 128 == 31`). Moments later, a trailing traffic car still driving at sample `159` looks up slot `31`, reads sample `287`'s lane metadata by mistake, concludes its lane ended, and despawns itself! Because our clean C++ port hadn't reproduced that 128-slot aliasing bug, our traffic car survived when it shouldn't have. Once the agents confirmed the exact overwrite with a live memory probe (`route[287] = 512/512`) and emulated the 128-slot wrap intentionally, all 2,400 ticks of Level 5 went solid green. The 1996 game was reading aliased ring memory, so our port now reads the exact same aliased memory on purpose.

Police pursuit captures threw one more curveball: two runs of *the original game itself* kept diverging from each other, and no port can match a reference that doesn't match itself. Tracing startup showed `ROADRASH.EXE` seeding MSVC's global `rand()` from `time()` at process launch and calling it four times to jitter the base speeds of reserve rider slots 9 through 14 *before* our per-race oracle seed was ever injected. Carrying the exact MSVC CRT PRNG state inside career state and reproducing those four startup jitter calls finally locked police pursuits down tick for tick.

## Visual bugs that only human eyes caught

**Missing cliffs and tunnels on Pacific Highway.** On October 16 I sent Claude a screenshot showing giant black triangular voids flanking the asphalt on Pacific Highway. Claude's initial guess (a widescreen clipping regression) turned out to be wrong: Pacific Highway opens inside a `"mountain"` terrain profile featuring sheer rock faces on one shoulder and an ocean drop-off on the other, a terrain enum our renderer was parsing and ignoring. Fixing mountain walls immediately exposed missing geometry at highway forks that an agent had mislabeled *"mountain sides"*: actually octagonal highway tunnels complete with ceiling fixtures and portal trim. To stop playing whack-a-mole by screenshot, Claude built an automated `oracle-terrain` harness that reconstructs world geometry at every recorded camera pose and diffs every road quad, cliff wall, tunnel arch, water plane, and guardrail vertex and texture ID against the original EXE. That test immediately caught two subtle bugs on its first run, including our tunnel renderer lighting every fourth ceiling lamp when all 88 recorded tunnel segments in the original game kept them dark.

**Widescreen drift and 10 fps slowdowns.** In `Hor+` widescreen mode, road trapezoids and roadside billboards were projecting around different optical centers, making trees drift sideways across lanes (and toggling back to `4:3` failed because two separate config flags were fighting each other). A week later, flipping on optional enhanced post-processing tanked my frame rate to 10 fps until Claude spotted three compounding mistakes: `run-macos.sh` was compiling unoptimized `Debug` binaries (7× slower in software rasterization), five full-screen pixel passes (color grading, bloom, motion blur, vignette, palette fades) were running single-threaded while rebuilding the 3D LUT from scratch on every frame, and horizontal thread striping left half the worker cores twiddling their thumbs in flat sky rows while lower cores ground through road geometry. Fixing all three jumped frame rates from 10 fps to 120 fps.

**An over-caffeinated Twitter demo bot.** When I asked Codex to record a two-minute autopilot gameplay clip for social media, it handed back a crisp video in which our biker threw ferocious haymaker punches into empty air nonstop for two straight minutes:

> why are you continuously punching in the video??? looks stupid!!

Restricting autopilot swings to opponents within melee range restored some dignity.

**Arguing with myself over hillside pixels.** Looking at the browser build one afternoon, I disliked how streaky and pixelated Napa's green hillsides looked. Claude politely informed me that was how 1996 software column stretching worked, and I overruled it:

> you agree that it looks broken in my screenshots, right??? can you fix the rendering? i dont care if its broken in the original game

Claude obligingly replaced the column stretcher with smooth world-anchored terrain texturing. It was objectively cleaner, and it immediately ruined the entire 1996 aesthetic:

> i dont like this smooth texture change. IT NEEDS TO LOOK LIKE THE ORIGINAL!

Claude reverted it without a word of complaint. I had completely contradicted myself inside sixty minutes, and the agent calmly implemented both halves.

{{< figure src="/img/road-rash/curve.jpg" width="640" alt="A rider leaning into a left-hand bend on Napa, with speckled green hillsides, dry grass on the right, scattered trees and snowy mountains behind" caption="The speckled hillsides, back to how the original draws them." >}}

**Bike-driven leathers.** While testing the Quick Race menu, I noticed every selectable character wore identical red-and-white leathers. Digging into the original palette tables taught me something I had never noticed as a kid: in Road Rash, your rider's jacket colors belong to the *motorcycle* you ride, not the character you pick.

## Shipping to the browser in 25 minutes

On October 25 I gave Codex a `/goal` prompt to compile the SDL3 C++ port to WebAssembly via Emscripten and deploy it to Vercel. Getting the Wasm build booting in Chrome went smoothly; hosting hit an immediate wall when the unpacked CD-ROM assets totaled **489.5 MB** (310 MB of which is full-motion video cutscenes), blowing right past Vercel's hobby-tier deployment limits.

> lets pivot. fuck vercel. i have a vps... it has dokku running on it.

Twenty-five minutes later, [road-rash.archit.xyz](https://road-rash.archit.xyz) was live off my Dokku VPS with automated CI deploys, HTTPS, and on-demand browser caching across all 341 original asset files.

{{< figure src="/img/road-rash/launcher.jpg" class="wide" alt="The road-rash.archit.xyz launcher: a Road Rash logo in orange and yellow, a large yellow Start Game card, a Quick Race panel with Napa Valley and the rider Axle selected and an orange Race button, and a Multiplayer panel with Host a room and an empty public rooms list" caption="The launcher today. The first one was worse." >}}

Putting the browser build in front of real players turned up a classic wave of web-deployment lessons:

- **Launcher taste.** The agent's first web landing page was, in my exact words, *"absolutly garbage"*: generic SaaS copy reading *"THE OPEN ROAD. IN YOUR BROWSER"* paired with an enormous banner above a postage-stamp canvas. Directing it to pull palettes and typography straight from the 1996 title art produced the current launcher.
- **Hidden TrueType fonts.** Menu text initially rendered in the wrong typeface until Codex inspected the CD-ROM and discovered EA's four custom fonts were standard Windows TrueType `.TTF` files disguised with `.DLL` extensions.
- **Torn JS/Wasm cache upgrades.** One early redeploy broke returning visitors with `LinkError: WebAssembly.instantiate(): Import #287 "a" "re": function import requires a callable` because browsers ran a cached yesterday's Emscripten `.js` loader against today's freshly downloaded `.wasm` binary. Content-hashing the `.wasm` filename *inside* the JS loader before hashing the loader itself eliminated torn upgrades, and CI now runs a four-hour poisoned-cache upgrade test on every deploy.
- **Day-one player bug reports.** Wiring up Sentry and PostHog caught private-browsing IndexedDB failures and Fullscreen API rejections overnight, while friends playing the link reported two glaring gameplay bugs: missing asphalt polygons at City intersections where lane counts changed, and broken player punch completion that prevented hitting rival bikers! I took the combat bug personally:

> how dare you release that without the ability to hit your rivals

{{< figure src="/img/road-rash/truck.jpg" width="640" alt="A blue pickup truck coming head-on at the rider on a Napa road, drawn as a large blocky sprite" caption="Oncoming traffic on Napa. The script driving this capture was not a good rider." >}}

## Cross-platform rollback multiplayer

The 1996 Windows release included *Mano-a-Mano*, a two-player head-to-head mode over dial-up modem or null-modem serial cable. On October 26 I asked Claude to reverse-engineer its synchronization model and design an internet multiplayer architecture for up to eight riders. Because our simulation was already 100% deterministic integer and fixed-point math, rollback netcode was a natural fit:

- Every connected client steps the full 60 Hz deterministic simulation locally.
- Only compact 16-bit per-frame input bitmasks travel across the wire.
- A lightweight authoritative coordinator (`rr-netd`, written in C++ after a 20-minute detour where I asked for Rust and changed my mind) seals a canonical input timeline per room and relays peer inputs over WebSockets / WebRTC data channels, complete with snapshot rollback, per-seat track-ring windows, and traffic/police synchronization.

{{< figure src="/img/road-rash/matrix.svg" class="wide" alt="Diagram. Bots on macOS ARM64, Linux x86-64, Linux ARM64, Windows x64, Windows ARM64 and WebAssembly in Node connect to rr-netd, which seals one input timeline per race. Every client runs the full simulation and the race hash is equal on all six." >}}

The automated cross-platform determinism matrix is easily the piece of infrastructure I am proudest of in the whole repo. On every CI run, headless bot clients on **six architectures** (macOS ARM64, Linux x86-64, Linux ARM64, Windows x64, Windows ARM64, and Node WebAssembly) join a single live `rr-netd` race, battle to the finish line, and assert bit-identical simulation state hashes at the checkered flag.

(Even `rr-netd` benefited from a cold review pass in November, which caught its `/net/health` HTTP check running synchronously on the real-time tick-sealing thread, where eight slow probes could stall every active race on the server for over a second.)

## How an unsequenced `+` broke every file on Windows

Bringing up native Linux/Steam Deck (Plan 33a) and Windows MSVC builds (Plan 33b) uncovered my favorite C++ language-lawyer bug of the project. On our very first cross-play test loading real game archives on Windows, *every single compressed asset failed to decompress*, even though macOS, Linux, and Wasm unpacked the exact same bytes cleanly.

The culprit sat inside one line of the LZ/Huffman bitstream decoder:

```cpp
const uint32_t dist = (uint32_t(in.decode(distance_code())) << extra) + in.get(extra) + 1;
```

{{< figure src="/img/road-rash/unseq.svg" class="wide" alt="Diagram of a bit stream with code bits, then extra bits, then the next symbol. Clang reads the code first and then the extra bits, which works. MSVC reads the extra bits first from where the code starts, then decodes from 4 bits too late, which gives garbage." >}}

In C++, the evaluation order of the left and right operands of `+` is unsequenced. Both `in.decode(...)` and `in.get(extra)` mutate the bit-reader cursor! Clang and GCC happened to evaluate the left operand (`in.decode(...)`) first and `in.get(extra)` second, matching the bitstream layout. MSVC evaluated the right operand (`in.get(extra)`) *first*, consuming raw extra-distance bits from the front of the Huffman symbol and shifting every subsequent read off by four bits into pure garbage. Both compilers were 100% standards-compliant. Splitting the expression across two sequenced lines fixed Windows instantly.

## Chasing the last menu pixels (and a 1994 sound card I don't own)

By late October, Claude was hunting down single-pixel discrepancies across the 2D front-end menus:

- Dumping the live 64K palette lookup table from the running EXE revealed menu bitmaps were encoded as `RGB565` rather than `RGB555`.
- Matching Windows 95 GDI font hinting required pinning FreeType `2.13.3` with exact Wine rasterizer flags.
- On several screens, the very last mismatching pixels turned out to be the menu selection arrow, which is drawn using Microsoft's `Wingdings` system font that isn't shipped on the Road Rash CD at all.

Eighteen out of twenty captured menu screens now match the 1996 release pixel for pixel.

In-race music posed a more philosophical limit. Road Rash scores its races with MIDI sequenced through custom SoundFont banks authored specifically for the Creative EMU8000 wavetable synthesizer chip on a physical Sound Blaster AWE32 ISA card. Claude squashed genuine synthesis bugs (including a misparsed attenuation register that had left every instrument `12.7 dB` too quiet) and built custom voice-allocation, chorus, and reverb buses, while scrupulously marking the final frequency response `"unmeasured"` in the docs. Eventually I asked the obvious question:

> what is AWE32 hardware?? do i have it?

Of course I didn't. Nobody developing on an Apple Silicon MacBook has a 14-inch 1994 ISA sound card plugged in, and Wine doesn't emulate an EMU8000 DSP either. It remains the one corner of the codebase where the agents explicitly labeled their constants *"best-effort hardware approximation"* rather than binary-verified truth.

## Looking back at six weeks of multi-agent chaos

**What hurt the most:**
- **Letting multiple autonomous agents push directly to `main`** burned several days in week two through orphaned commits, half-staged files, and abandoned lock claims until per-worker `git worktree` isolation went into `AGENTS.md`.
- **Optimistic documentation drift.** Left unchecked, coding agents love marking checklists complete, at one point leaving task checkboxes at `0` on a four-commit feature while logging a `"full ASan suite pass"` that had actually only run a narrow test filter (later corrected by a reviewer commit bluntly titled `docs: correct ASan to focused-only, was never full suite`). Cold adversarial review sessions were the only reliable antidote.
- **Mid-flight quota cutoffs.** Hitting provider usage ceilings halfway through deep debugging turns happened regularly; mandatory session handoff notes made those abrupt stops survivable.
- **Human whiplash.** Between flip-flopping from C++ to Rust and back in twenty minutes, demanding smooth hillsides and immediately demanding speckled hillsides back, and typing plenty of frustrated all-caps, I was easily the most erratic participant in the repo. The agents absorbed all of it without ego.

**What surprised me most:**
Coding agents excel at the exact kind of relentless, tedious precision that usually kills hobby reverse-engineering projects: bisecting state drift across 2,400 frames, independently re-decompiling 1,500 functions to verify pseudocode, or writing an 82-line `reflog` incident report rather than panicking and running `git push --force`. Conversely, they still struggle with subjective aesthetic taste (every greenfield UI layout they invented looked awful) and need a human playtester to look at a frame and say *"those bikers aren't punching anyone"*. Once paired with a deterministic Wine oracle that could answer *"what exact integer was in register `eax` at tick 1,995?"*, almost every argument resolved itself.

## Where the port stands

| Verification check | Current status |
| --- | --- |
| Napa Valley Level 1 (full 14-rider field) | **2,400 / 2,400** simulation ticks match bit-for-bit |
| Recorded human-input race replay | **1,431 / 1,431** simulation ticks match |
| Police pursuit, siren & arrest state machines | Tick-exact across all captured scenarios |
| Front-end menu layout sweep | **223 / 223** original menu items verified |
| Binary career save files | Round-trip byte-for-byte with 1996 saves |
| Automated test suite | **134 / 134** passing on macOS & Linux (ASan, UBSan, TSan clean) |
| Repository footprint | ~93,000 lines of C/C++, 39 plans, 386 agent handoff docs |

Still open on the punch list: full 2,400-tick oracle parity sweeps across the remaining four courses and higher career levels, authentic AWE32 hardware recordings for wavetable timbre comparison, and physical device testing for the Android gameplay APK (alongside deeper hardware passes beyond clean-VM smoke tests on Windows, Linux, and Steam Deck).

Even the famous FMV arrest sequence works out of the box, which I rediscovered by accident while capturing screenshots for this article when an automated camera script left my bike idling at the starting line for two minutes until a patrol officer casually pulled up alongside me:

{{< figure src="/img/road-rash/busted.jpg" width="640" alt="The original game's arrest cutscene: a grinning police officer in sunglasses leaning over a rider in a helmet, police lights behind, with the text BUSTED! There's no escaping the long arm of the law!" caption="The original arrest cutscene, played by the port after the capture script left the bike sitting at the start." >}}

You can race right in your browser at **[road-rash.archit.xyz](https://road-rash.archit.xyz)**, and dig through all 39 plans and the C++20 source at [github.com/arkits/road-rash](https://github.com/arkits/road-rash).
