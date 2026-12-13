+++
title = "Road Rash: Six Weeks, Five Agents, One 1996 EXE"
date = "2026-11-22"
thumbnail = "/img/road-rash/start.jpg"
author = "Archit"
description = "A dev log of porting the Windows 95 Road Rash to native C++ on macOS, Android, Linux, Windows and the browser, mostly by directing a crowd of AI coding agents."
tags = ["road-rash", "reverse-engineering", "c++", "sdl3", "webassembly", "ai-agents", "retro", "dev-log"]
+++

On September 28 I typed this into Codex:

> I have Road Rash 1997 Windows in this folder. Can you decompile and recompile it to run on a modern macOS machine?

Codex gave a sensible answer. The EXE was stripped 32-bit x86 with no source. It leaned on DirectDraw and DirectSound. A native port meant serious reverse engineering, and I should probably try Wine.

My next message, the following evening:

> No wine! I want native port for macos and android. BEGIN WORK

705 commits later, most of them in the first six weeks, [arkits/road-rash](https://github.com/arkits/road-rash) is a C++20 and SDL3 port of the 1996 Windows rerelease. It has the full front end, careers, the shop and saves, all five courses, the AI field, combat, traffic, pedestrians, cops, music and cutscenes. It runs on macOS, Android, Linux, Steam Deck, Windows and in the browser at [road-rash.archit.xyz](https://road-rash.archit.xyz). Online mano-a-mano takes up to eight players. A 2400-tick Napa race with all 14 riders matches the original game tick for tick.

{{< figure src="/img/road-rash/start.jpg" class="wide" alt="Road Rash running in a browser: a rider in pink and yellow on a two-lane Napa Valley road with hills, picnic tables, pedestrians and other riders ahead, and the original bike dashboard with speedometer and tachometer at the bottom" caption="Napa Valley, a few seconds after the start, in the browser build. Captured in December 2026." >}}

I wrote very little of the code. This post is about what I did do. I steered five AI agents, yelled at them, cleaned up after them, and watched them solve problems I wouldn't have known how to start.

{{< figure src="/img/road-rash/commits.svg" class="wide" alt="Bar chart of commits per day from September 28 to November 22, 2026. Small bars in early October, a peak of 164 on October 12, a second cluster around October 25 and 26, smaller bars to early November, then almost nothing." >}}

## The cast

- **Codex** started it and kept coming back. 57 sessions on this project.
- **OMP** was the main client for most of October. It ran Meta's Muse Spark models through the OpenCode provider and did the long autonomous grinds with lots of subagents.
- **Claude Code** had 49 sessions. Reviews, plans, the Windows and Linux work, pixel work on the front end, multiplayer, and most of the "why does this look broken" debugging.
- **Muse Code** took over the police work around October 18 and came back in November for simulation parity.
- **OpenCode** and **Gemini** show up in the git history with a fuzzing fix, a docs commit and one memorable `git reset`, but left no conversations I could recover.

The prompt I pasted most often went, word for word, into every one of them:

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

That last line has a typo I never fixed. It turned out to be the most important instruction.

## Week 1: a playable Napa in a day

The first session went further than I expected. By the end of September 29 Codex had decompiled 1,585 functions into research pseudocode and verified 429 resource entries across 13 game files. It had a macOS viewer showing the original menus and scenery, and had installed a viewer APK on my Android device.

{{< figure src="/img/road-rash/native-road-napa.jpg" width="640" alt="Early port screenshot: grey road with white lane lines over flat green fields and a blue sky, with debug text reading NAPA.CRS sample 300/6224 branch 0, original road geometry, placeholder shading" caption="September 29. Napa's real road geometry from NAPA.CRS, drawn in flat placeholder colours." >}}

That evening it ported the bike physics, meaning throttle, brake, steering, gears and traction. Then movement along the course, a chase camera and a playable single race on Napa.

{{< figure src="/img/road-rash/native-game-napa.jpg" width="640" alt="Early port screenshot: original rider sprites in red, green, purple and yellow racing on the placeholder road, with a debug HUD reading NAPA, place 6/8, speed 78, gear 4" caption="Later the same day. Original physics, AI and sprites on the placeholder road." >}}

On October 1 and 2 it added sprites with per-rider colour remaps and seven AI opponents with their original personalities and rubber-banding. Then rider contact, and combat with punches, kicks, weapons and knock-offs. It also brought up the front end from the EXE's own menu tables, the disc's TrueType fonts, career saves, audio and video.

{{< figure src="/img/road-rash/native-game-combat.jpg" width="640" alt="Early port screenshot: a pack of riders bunched together with YOU and THEM damage bars at the top left and debug text listing Z punch, X kick, C backhand" caption="October 1. Combat works. The YOU and THEM bars track damage." >}}

## The oracle

The decision that mattered most that week was the oracle. A port can look right and still be wrong in a hundred small ways, so the agents built a way to ask the original game what it would do.

{{< figure src="/img/road-rash/oracle.svg" class="wide" alt="Diagram. On the left, the unmodified ROADRASH.EXE runs under Wine with a fake AWEMAN32.DLL that patches call sites into dump hooks and writes a per-tick dump. On the right, the native port replays the same inputs and writes per-tick state. A diff of the two reports the first divergent tick." >}}

Road Rash statically imports one function from `AWEMAN32.DLL`, the Sound Blaster AWE32 driver. The oracle is a fake `AWEMAN32.DLL`. It forwards that one import to the renamed real driver, and on load it patches `call` instructions inside the running EXE so they jump into dump hooks:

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

Run the unmodified EXE under Wine with that DLL and you get a dump of the simulation on every tick. Every rider's position, velocity, animation, RNG state, scheduler ring and draw list. The port replays the same inputs and compares field by field.

So I said "No wine!", and Wine became the test rig. It never runs at game time, though.

## Week 2: too many agents, one `main` branch

On October 11 I moved OMP in as the main client with this:

> Port Road Rash to natively run on macOS and Android. Focus on porting first level of the game with complete traffic, physics and AI. Need as close to original as possible.

Then I mostly typed "continue". October 12 had 164 commits, and a lot of them look like this:

```text
docs: REA-confirmed AI state step 0x00408ad0 + reset 0x00408df0 (plan 10 Task 6 port input)
docs: REA-confirmed police chain 0x00406b80/0x00407860/0x00407f30 (plan 11 Task 6 port input)
docs: REA-confirmed MIDI volume/teardown ... via parallel subagents, chain complete
```

`rea-agents` is a decompiler front end the agents could call from the shell. The workflow settled into this. One agent ports a function from pseudocode. Another re-decompiles the same address on its own and confirms the pseudocode is identical down to whitespace. Only then does the port count. It's slow and boring, and it caught real mislabels. One function a scout called an "audio path resolver" turned out to construct a serial-port session.

It also got chaotic. Codex, Claude, OMP and OpenCode were all working in the same checkout, all told to commit and push to `main`. Things broke in ways I hadn't thought about:

- Agents ran `git add` on their own paths, and another agent's staged files rode along into the commit.
- On October 14 an OpenCode session tried to undo a bad commit with `git reset HEAD~1`. A Codex worker had committed in the four minutes since, so the reset orphaned Codex's commit. The agent noticed, stopped touching git, and wrote an 82-line incident report with reflog evidence that nothing was lost.
- On October 18 Muse staged only its own hunks with `git add -p` so it wouldn't commit another session's edits. It misplaced three blocks and left `race.cpp` uncompilable on `main`.

So I asked Codex to read every AI session on the project and propose fixes. It read 18 conversations, then 53 on a second pass. The result was the `AGENTS.md` that runs the repo now:

- a worktree and a separate build directory per worker
- explicit claims on which files each worker owns
- verification gates, capture receipts and build provenance
- a handoff doc at the end of every session

There are 386 of those handoffs in `docs/agent-handoffs/` now. They are the only reason a fresh agent could pick up where another left off.

The oracle went down that same week. Every capture died after two frames with a Wine page fault, and it took two separate diagnoses. First, a `g_race_started` flag in the proxy got set on the first menu entry and never cleared, so the dump kept writing menu-background ticks after an abandoned race. Then the real killer. The billboard hook wasn't forwarding correctly, and actor records overflowed into the game's own frame globals. A Codex worker caught `g_frame` going *backwards* inside a single frame. The fix capped actor records at 512 and reset them on every present.

## How far along are we?

On October 14 I asked Claude how much was done. It said about 55% by features and 15 to 20% by proven fidelity. Codex said 65% the next day. The useful part of Claude's review was one line:

> Most important: the game races with different code than the tests check.

Three separate places built a race: the game, the soak test and the oracle replay. Only the test paths had the AI personality tables, the attack timing data, nitro, the track ring and the original finish line. In the game I was actually playing, AI opponents never overtook. That explained my first playtest complaint, that the AI riders had "pulled over to the side".

Plan 26 merged all three into one race factory. OMP wrote it and Claude reviewed it, and the review caught OMP's regression. Career races now ignored the bike you'd bought in the shop.

That split ended up being the pattern I liked best. One autonomous agent grinds. A second one, with no stake in the code, reads the diffs.

## Chasing ticks

The fidelity goal was simple to state. Record a race in the original, replay the same inputs in the port, and match every compared field on every tick. Getting there was a long run of "first divergence at tick N".

{{< figure src="/img/road-rash/ticks.svg" class="wide" alt="Progress bars from 0 to 2400 ticks. The first divergence moved from tick 189 to 371 to 702, then a human-driven capture matched 1431 of 1431 ticks and the 14-rider field matched 2400 of 2400." >}}

- **Tick 189.** The terrain walker's RNG draws happened in a different order. Porting the live ring setup walks moved the divergence to 371.
- **Tick 371.** Rider velocity mismatch. Ring-built terrain slices had to feed the physics ground. Now 702.
- **Tick 702.** RNG drift traced to solid roadside objects. The original sweeps every roadside box and billboard in the rider's slice against collision boxes copied from the sprite's *frame 2*, then runs the full bike contact handler. The mass products also have to wrap like x86 `imul`. After that, a human-driven capture matched 1431 of 1431 ticks.
- **Tick 713, level 5.** Codex found that a crashed rider's body has a static collision callback the port skipped. The original calls `rand()`, gets 7071, and shifts the body by `7071 % 33 - 16`, which is −7 units. That one missing call explained the RNG offset, an animation mismatch and a seven-unit gap in finish distance at once.

My favourite was **tick 1995** on Napa level 5. A traffic car got removed in the original and not in the port, and the agents spent a whole day on it.

{{< figure src="/img/road-rash/ring.svg" class="wide" alt="Diagram of the track ring. Track samples 120 to 320 run along the top with the camera at 200. A ring of 128 slots sits below. Sample 287 writes its lane word into slot 31. A traffic car behind the camera at sample 159 also maps to slot 31 and reads sample 287's value." >}}

The track ring spans exactly `0x8000` in Q8 fixed point, which is 128 samples. The hypothesis was that a car behind the camera reads its lane word from a slot indexed mod 128, so it sees a stale value written for a different sample 128 further ahead. The agents predicted which sample each car would read and confirmed one with a probe, `route[287] = 512/512`, which matched the observed flip. They refuted a competing "newest in window" variant and ported the slot rule. Level 5 went green.

The original was reading stale memory. The port now reads the same stale memory, on purpose.

Another one. Police captures kept diverging between runs *of the original game*, and the port can't match something that doesn't match itself. The game seeds `rand()` from `time()` at launch, then uses it to jitter the speeds of spare rider rows 9 to 14 before the oracle's seed ever applies. The port now carries the C runtime's RNG state in the career and does the same jitter at all four call sites.

## Things that looked broken

**Pacific Highway black wedges.** On October 16 I sent Claude a screenshot of big black triangles beside the road. Its first guess, a regression from the widescreen fix, was wrong. Pacific Highway starts in "mountain" terrain, a rock wall on one side and a cliff to the sea on the other. The port read that terrain type and never drew it.

The next round of screenshots showed that what it had called "mountain sides at road splits" were tunnels, which it also had to port. An eight-sided arch, ceiling lights, a trim around the mouth. Then it built an `oracle-terrain` test that rebuilds the scene from each recorded camera position and checks every road, wall, tunnel, water and rail piece against the original, corners and texture included. That test caught two more bugs straight away. One was that the port lit every fourth tunnel section, and in the 88 recorded sections the original never did.

**Widescreen.** In Hor+ widescreen, road slices and scenery were centred on different points, so objects drifted into the lane. Switching back to 4:3 didn't work either, because there were two hidden widescreen settings.

**10 fps.** On October 25 I turned on the enhanced visuals and got about 10 fps. Claude found three things:

1. `run-macos.sh` built Debug, which made the CPU renderer about 7x slower.
2. Colour grading, bloom, motion blur, vignette and palette fades each ran single-threaded over every pixel, and the grade table was rebuilt every frame.
3. The rasterizer gave each thread one horizontal strip, so the sky threads sat idle while the road threads worked.

After the fixes it ran at 120 fps.

**The demo video.** I asked Codex for a two-minute in-engine gameplay video for Twitter. It made a nice one in which the autopilot punched nonstop for two minutes at nobody.

> why are you continuously punching in the video??? looks stupid!!

The fix was to attack only riders within reach.

**Smooth terrain.** In the web build, Napa's hillsides looked streaky and speckled. Claude first told me that matched the original. I pushed back:

> you agree that it looks broken in my screenshots, right??? can you fix the rendering? i dont care if its broken in the original game

So it painted the grass as one continuous ground-fixed texture. It was smoother, and it looked nothing like Road Rash.

> i dont like this smooth texture change. IT NEEDS TO LOOK LIKE THE ORIGINAL!

Reverted. I contradicted myself inside one hour, and the agent just did both.

{{< figure src="/img/road-rash/curve.jpg" width="640" alt="A rider leaning into a left-hand bend on Napa, with speckled green hillsides, dry grass on the right, scattered trees and snowy mountains behind" caption="The speckled hillsides, back to how the original draws them." >}}

**Rider colours.** In the quick-race picker, every character rode in the same red and white. In the original, a rider's colours come from the *bike*, not the character. I never knew that.

## The browser

On October 25 I gave Codex a `/goal` to make the port run in the browser and deploy it to Vercel. Emscripten and SDL3 got the game running quickly. Hosting was the problem. The game files come to 489.5 MB, 310 MB of that video, which doesn't fit Vercel's hobby tier.

> lets pivot. fuck vercel. i have a vps... it has dokku running on it.

Twenty-five minutes later it was live at road-rash.archit.xyz, with deploys from CI, HTTPS, and all 341 game files served and cached in the browser.

{{< figure src="/img/road-rash/launcher.jpg" class="wide" alt="The road-rash.archit.xyz launcher: a Road Rash logo in orange and yellow, a large yellow Start Game card, a Quick Race panel with Napa Valley and the rider Axle selected and an orange Race button, and a Multiplayer panel with Host a room and an empty public rooms list" caption="The launcher today. The first one was worse." >}}

Some things from that day:

- **The first launcher** was, in my words, "absolutly garbage". Slogans like "THE OPEN ROAD. IN YOUR BROWSER", a giant logo and a tiny game window. The redesign took its look from the original title screen instead.
- **The fonts** didn't match. Codex looked at the ISO and found the game's four fonts were plain TrueType files renamed to `.DLL`.
- **A stale loader** killed the live site after one deploy with `LinkError: WebAssembly.instantiate(): Import #287 "a" "re": function import requires a callable`. A cached old JS loader was running against a new Wasm module. The fix fingerprints the JS and Wasm together and embeds the hashed Wasm filename in the loader before the loader itself is hashed. CI now tests an upgrade from a poisoned old loader cached for four hours.
- **Sentry and PostHog** went in that night. By the next morning Sentry showed real players hitting storage failures from private browsing, fullscreen APIs that threw, and false "unclean exit" reports across tabs.

I posted it. Players came back with two complaints. Road pieces were missing at intersections, and there was no way to hit other riders. I took the second one personally:

> how dare you release that without the ability to hit your rivals

Player swing completion had a bug, and City had gaps where lane widths changed.

{{< figure src="/img/road-rash/truck.jpg" width="640" alt="A blue pickup truck coming head-on at the rider on a Napa road, drawn as a large blocky sprite" caption="Oncoming traffic on Napa. The script driving this capture was not a good rider." >}}

## Multiplayer

The original has mano-a-mano, a two-player mode over modem or serial cable. On October 26 I asked Claude to work out how it worked and plan a modern version over the internet. The design is deterministic rollback:

- every client runs the full 60 Hz integer simulation
- only 16-bit input words cross the network
- a small C++ server, `rr-netd`, seals one authoritative input timeline per race

I briefly told it to rewrite the server in Rust, then twenty minutes later said never mind and went back to C++. The plan doc has commits for both. Then came protocol codecs, per-seat track ring windows, per-seat traffic and police, race snapshots, a rollback core, clock sync, WebRTC data channels, and bots for testing.

{{< figure src="/img/road-rash/matrix.svg" class="wide" alt="Diagram. Bots on macOS ARM64, Linux x86-64, Linux ARM64, Windows x64, Windows ARM64 and WebAssembly in Node connect to rr-netd, which seals one input timeline per race. Every client runs the full simulation and the race hash is equal on all six." >}}

The determinism matrix is the part I'm proudest of, and I didn't write a line of it. CI runs bots on six platforms. They all join one live room, finish a race, and report equal hashes.

A November review caught that the server's `/net/health` endpoint ran on the race-sealing thread and could block for up to 200 ms per request, eight per loop. A few slow health checks could stall every race on the server for over a second. It now answers from a non-blocking responder.

## Windows, Linux, and an unsequenced `+`

Claude wrote plan 33a for Linux and Steam Deck and plan 33b for Windows, then worked through them task by task. The best bug of the project came from the first cross-play run with real game data on Windows. Every compressed resource failed to unpack.

```cpp
const uint32_t dist = (uint32_t(in.decode(distance_code())) << extra) + in.get(extra) + 1;
```

{{< figure src="/img/road-rash/unseq.svg" class="wide" alt="Diagram of a bit stream with code bits, then extra bits, then the next symbol. Clang reads the code first and then the extra bits, which works. MSVC reads the extra bits first from where the code starts, then decodes from 4 bits too late, which gives garbage." >}}

The two operands of `+` are unsequenced in C++. Clang read the Huffman code first. MSVC called `get()` first and read the extra distance bits before the code they belong to. Both are legal, and on MSVC it corrupted every packed file in the game. The fix is two statements. Without a determinism test across five platforms, it could have sat there a long time.

## Pixel-exact menus and a sound card I don't own

By late October Claude was chasing the last pixels on the menus.

- Menu pictures turned out to be RGB565, not 555. The agents found that by dumping the original's 64K colour lookup table live from the running game.
- Text needed glyphs that match Windows GDI hinting, so it pinned FreeType 2.13.3 to match Wine's rasterizer.
- The last mismatched pixels on several screens were the focus arrow. It's drawn in Wingdings, a Windows system font that isn't on the disc.

18 of 20 captured screens now match the original pixel for pixel.

Then race music. The songs are MIDI played through SoundFont banks made for the EMU8000 chip on the Sound Blaster AWE32. Claude fixed real bugs. One misread attenuation value had put every note 12.7 dB too quiet. It also wrote a voice engine and reverb and chorus buses. It kept calling the timbre "unmeasured", until I asked:

> what is AWE32 hardware?? do i have it?

I don't. Nobody with a Mac does. Wine has no EMU8000, so there's nothing original to compare against. It's the one part of the port where the agents said outright "this is our best guess" and labelled the code that way.

## What went wrong, overall

- **Shared `main` with autonomous agents** caused most of the pain. Orphaned commits, broken builds, files claimed by sessions that had died. Worktrees and ownership files fixed most of it, but only after I'd lost a few days.
- **Status drift.** Agents happily wrote "done" into docs. Plan checkboxes showed 0 tasks finished on a plan with four committed tasks. One agent recorded a "full ASan suite" pass that was really a focused subset. A later agent corrected it in a commit titled `docs: correct ASan to focused-only, was never full suite`. Adversarial review sessions were the only thing that kept the docs honest.
- **Usage limits.** Several Claude sessions ended mid-task with "usage limit reached". The handoff docs made that survivable.
- **Me.** Contradictory instructions, Rust and C++ flip-flopping, and a lot of all-caps. The agents took it in stride, which says something about them and maybe less about me.

## What surprised me

The agents are very good at patient, boring, exact work. Bisecting a divergence across 2400 ticks. Re-decompiling the same function twice to confirm it. Writing an incident report instead of trying another `git reset`. Nobody does that work for a hobby port, which is why hobby ports usually aren't exact.

They're worse at taste. Every UI they designed on their own was bad. They also needed a person to say "this looks broken" before they'd question their own evidence.

The oracle made the rest work. Once an agent could ask the original game "what's the value at tick 1995", most arguments ended.

## Where it stands

From the README:

| Check | Result |
| --- | --- |
| Napa level 1, 14-rider field | 2400 / 2400 ticks match |
| Human-input capture | 1431 / 1431 ticks match |
| Police pursuit, siren, arrest | tick for tick on the captured scenarios |
| Front end | all 223 original menu items pass the layout sweep |
| Saves | seeded saves round-trip byte for byte |
| Tests | 134 / 134 on macOS and Linux, ASan, UBSan and TSan clean |
| Size | about 93,000 lines of C and C++, 39 plans, 386 handoff docs |

Still open are simulation parity on the other courses and levels, the AWE32 timbre, and testing on real hardware. The README lists the Android game build as not yet tested on a device, and the Windows, Linux and Steam Deck builds as smoke-tested on clean installs only. The last commit, on November 22, fixed how split roads draw on Peninsula.

The arrest scene works too. While I was grabbing screenshots for this post, one capture script never touched the throttle. About two minutes in, a cop pulled up to the parked bike.

{{< figure src="/img/road-rash/busted.jpg" width="640" alt="The original game's arrest cutscene: a grinning police officer in sunglasses leaning over a rider in a helmet, police lights behind, with the text BUSTED! There's no escaping the long arm of the law!" caption="The original arrest cutscene, played by the port after the capture script left the bike sitting at the start." >}}

Play it at **[road-rash.archit.xyz](https://road-rash.archit.xyz)**. The code is at [github.com/arkits/road-rash](https://github.com/arkits/road-rash).
