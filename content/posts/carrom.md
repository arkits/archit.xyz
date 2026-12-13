+++
title = "Carrom: The Physics Took an Evening, the Feel Took Two Weeks"
date = "2026-08-16"
thumbnail = "/img/carrom/hero.jpg"
author = "Archit"
description = "Building a 3D carrom game for the browser with Claude Code. A deterministic physics engine and a bot were done in one evening and never changed again. Everything after that was the camera, the wood grain, a menu that wouldn't come back, and teaching the bot to look like it was aiming."
tags = ["carrom", "game", "physics", "three.js", "react-three-fiber", "ai-agents", "dev-log"]
+++

Carrom is played on a square, powdered wooden board with a circular pocket cut into each corner: nine white coins, nine black coins, a red queen racked at the center, and a heavier acrylic striker that you flick with one finger from a baseline along your edge. On a well-powdered board the pieces glide with crisp linear deceleration, and a well-judged bank shot sends a coin kissing off a back rail and straight into a far pocket.

Back in August, I wanted a browser version against an AI opponent that actually felt like real carrom. Together with Claude Code, I built [carrom.archit.xyz](https://carrom.archit.xyz) (source on [GitHub](https://github.com/arkits/carrom)).

{{< figure src="/img/carrom/hero.jpg" class="wide" alt="The title screen. A wooden carrom board in perspective on a green baize table, with the coins racked in the centre circle, the maroon striker with a gold star in front of them, and printed corner ornaments. Bottom left, a serif Carrom wordmark with choices for your coins, White or Black, and the opponent, Easy, Medium or Hard. Bottom right, a gold Start button." caption="The title screen today. Behind the controls, two bots play a live game while the camera slowly orbits the table." >}}

Reading back through `git log` to write this post, the project's history divides cleanly into two halves. Everything an automated unit test can verify (continuous collision physics, International Carrom Federation rules, a Monte Carlo bot, and a working 3D renderer) was finished in a single two-and-a-half-hour sprint on the first night, and `src/engine/` hasn't needed a single edit since. Every commit over the next two weeks chased things no unit test knows how to grade on its own: a camera pan that triggered motion sickness, stretched wood grain at mitered corners, clipped board shadows, and an AI opponent that fired shots without telegraphing where it was aiming. That second half took far more calendar time, and it is the entire reason the game feels good to play.

## Writing the spec and 17-task plan before any code

{{< figure src="/img/carrom/timeline.svg" class="wide" alt="Timeline of all 37 non-merge commits. Aug 3 night: 23 commits in 2 hours 21 minutes, from the spec at 21:46 and the plan at 22:10, through physics done at 22:59 and the first 3D frame at 23:41, to playable at 00:07. Aug 5 night: 12 commits in 2 hours 6 minutes, a polish spec, a menu bug fix, a graphics pass and a restyle. Aug 15 and 16: two commits, the attract loop with a telegraphed bot, and a backward aim fix." >}}

Commit #1 in the repository isn't application code at all; it is a 369-line design specification drafted with Claude and reviewed up front. It locks down the rule set (simplified ICF singles), the two-stage slingshot aiming gesture, camera framing, and module boundaries, while explicitly cutting doubles, multi-board match scoring, pass-and-play, and online multiplayer from v1. Commit #2 is a 5,446-line implementation plan decomposing that spec into 17 self-contained tasks, each with explicit test cases written out ahead of time.

From there, execution ran as an adversarial two-agent loop: a fresh implementer subagent built one task test-first, an independent reviewer subagent audited the diff against the plan, and any objections went back for rework until the reviewer signed off, logging every round into a persistent progress ledger. Twenty-one commits after the plan landed, at 00:07, the game was playable end to end.

## One pure function at the heart of the architecture

The single best constraint in the v1 spec is that the entire game revolves around one deterministic, side-effect-free function:

```ts
simulate(state: BoardState, shot: Shot): SimulationResult
// SimulationResult = { frames: Frame[], events: PhysicsEvent[], final: BoardState }
```

A `Shot` is just four floating-point numbers: baseline offset, aim angle, launch speed, and spin. Everything inside `src/engine/` is pure TypeScript with zero imports from React, Three.js, or the browser DOM, and the spec explicitly forbids `Math.random`, `Date.now`, and iterating over unordered sets or maps. Hand `simulate()` the same board state and the same four shot numbers, and it returns byte-identical trajectory frames every single time (verified by running a full-power opening break twice and diffing the serialized JSON).

{{< figure src="/img/carrom/layers.svg" class="wide" alt="Architecture diagram. You drag the striker and release, which produces a shot of four numbers. The engine, pure TypeScript, runs simulate with the board and shot, producing frames, events and a final board. These go into the Zustand store, the only bridge. The React Three Fiber renderer reads frame N and lifts x and y into 3D. Audio is driven by impact energy. The bot, in a Web Worker, calls the same simulate function 64, 400 or 1,500 times and keeps the best shot." >}}

Isolating the simulation behind that pure boundary paid off three separate ways:

1. Every physics and rules edge case runs directly in Node tests in milliseconds without spinning up a headless browser.
2. The AI bot evaluates candidate shots by calling the *exact* production physics and rules engine inside a Web Worker rather than relying on a simplified heuristic model that drifts from reality.
3. If I ever add networked multiplayer, two browsers only need to exchange four numbers per turn.

Downstream of the Zustand store, the React Three Fiber renderer is purely a stateless projector: it reads `frames[N]`, lifts 2D board `(x, y)` coordinates onto `(x, height, y)` in 3D space, and triggers procedural Web Audio clacks proportional to each collision's impact energy.

## Solving exact time of impact instead of stepping frames

Physics was the subsystem I cared most about getting right because carrom shots move fast. A firm flick launches the striker at roughly `4 m/s`. Traditional discrete game loops advance every body by `v * dt` once per 60 Hz frame and then check whether any circles overlap. At `4 m/s` and 60 fps, however, the striker jumps **6.7 cm per frame**, more than *twice* the diameter of a 3.02 cm carrom coin, meaning a coin sitting directly in the striker's path can easily fall completely between two consecutive frame positions and never register a hit:

{{< figure src="/img/carrom/tunnel.svg" class="wide" alt="Two panels drawn to scale. Left, step and check at one sixtieth of a second: five striker positions 6.7 centimetres apart along a line, and a coin just above the line between the second and third positions, never overlapped, so the striker tunnels through it. Right, exact time of impact: the same line, but solving the quadratic for when the discs touch puts the striker in contact with the coin 0.0019 seconds after frame n+1, and the coin is knocked away." >}}

Instead of discrete position sampling, our solver uses continuous collision detection (CCD) within each `1/240 s` physics substep. For every pair of moving discs, it analytically solves the quadratic equation `|p + v·t| = r₁ + r₂` for the earliest contact timestamp `t` (alongside exact contact times against all four rail cushions). The engine advances every piece straight to that earliest impact instant, resolves the impulse, and repeats until the `1/240 s` window is consumed. Because collisions are solved in continuous time, a max-power striker can never tunnel through a coin.

Sliding friction got the same physical care. Most casual 2D games fake friction by multiplying velocity by `0.98` on every frame, producing an exponential ease-out curve where pieces creep endlessly like a CSS animation before snapping to zero. Real discs sliding across boric-acid powder obey dry **Coulomb friction** (constant deceleration `a = -μg`), losing speed linearly until they come to a crisp, decisive halt.

Plotting a real max-power opening break straight out of `simulate()` shows that linear signature clearly:

{{< figure src="/img/carrom/break-paths.svg" class="wide" alt="Top-down plot of the board with the paths of all 20 pieces during one break. The striker, orange, travels straight up from the baseline into the pack and stops near the centre. White and black coins fan out in straight segments, bouncing off cushions, and the red queen moves only a short way. Notes: 4.0 metres per second launch, contact at 0.049 seconds, 51 collisions, 25 cushion bounces, all asleep at 2.15 seconds, byte-identical on a second run, about 2 milliseconds per simulate call." >}}

{{< figure src="/img/carrom/speed.svg" class="wide" alt="Line chart of speed against time for the same break. The striker, orange, drops from 4 metres per second to about 0.37 at the first impact, then falls along a straight line, gets a small bump from a later collision, and stops at about 1.1 seconds. A white coin, blue, jumps to 0.75 metres per second, falls in straight segments with several sudden changes at collisions, and stops at about 1.7 seconds. A dashed grey exponential curve shows the gentler ease-out that per-frame damping would give." >}}

Every velocity slope between collisions is a straight line: the heavier, smoother striker sheds `0.44 m/s²` while coins shed `0.54 m/s²`. Every physical constant lives in one file (`constants.ts`) in real SI units matching tournament equipment: a `73.7 cm` playing surface, `3.02 cm` coins weighing `5.5 g`, a `4.13 cm` striker weighing `15 g`, `0.92` coin-to-coin restitution, and `0.70` rail restitution.

## Three green unit tests that our reviewer proved were useless

Reading the review ledger (`.superpowers/sdd/2026-08-03-carrom-3d/progress.md`) afterward turned up a fascinating pattern: three separate times during the physics sprint, the implementer agent submitted green tests that looked thorough on the surface and actually proved nothing at all.

- **Task 4: An inverted spin sign that created free energy.** Taking a formula from the written implementation plan, the implementer had a flipped minus sign on the tangential spin term during disc-to-disc impacts. As a result, spinning collisions slightly *created* kinetic energy (yielding a post-impact energy ratio of `1.0061` instead of `< 1.0`), meaning a chaotic break could actually accelerate! The unit test meant to guard spin transfer had merely asserted `expect(spin).not.toBe(0)`, which happily passes when the sign is backwards. Because fixing the physics formula meant deviating from the approved plan doc, the agents paused and escalated to me; I sided with the reviewer, and commit `b7566e2` fixed the sign and tightened the test to assert strict kinetic-energy decay (bringing the ratio to `0.934`).
- **Task 5: A tunneling test that passed even when the striker tunneled.** On the continuous-collision loop, the reviewer demonstrated that ripping out exact time-of-impact solving completely still passed the `"does not tunnel"` test **25 out of 25 times** because the striker phased straight through the target coin, rebounded off the back rail, and clipped the coin on the return trip, satisfying *"coin moved"*! The rewritten test asserts that the *very first* collision event is striker-on-target within a single substep of analytical flight time, and the reviewer explicitly verified it by stubbing `pairTOI -> null` and watching the test fail immediately.
- **Task 6: A penalty-respot test masked by neighboring pieces.** When a foul returns a pocketed coin to the center circle, overlapping pieces force a spiral search for an open spot, which must never place a coin inside a corner pocket. The implementer's fix was right, yet reverting the fix left its regression test green because surrounding coins in the test fixture blocked the search before it ever reached the pocket radius. A second review round replaced it with a black-box test verified to fail when the guard was removed.

A human skimming three hundred lines of clean TypeScript and green Vitest output at 11 p.m. would almost certainly have rubber-stamped all three PRs. Having a second agent deliberately break the implementation to verify that each new test actually fails was easily the best quality habit of the build.

## An AI opponent that just runs `simulate()` 1,500 times

The bot contains zero handwritten carrom strategy trees. All it knows how to do is propose geometrically plausible aim angles and test them against the real physics engine:

{{< figure src="/img/carrom/bot.svg" class="wide" alt="Bot diagram. Left: a board with a striker on the baseline and a white coin, with three kinds of candidate aim line, direct at the coin, at the ghost-ball position that sends the coin to a pocket, and at the coin's mirror image in a cushion. Middle: repeat N times, pick a random baseline position, a candidate line with up to 3 degrees of jitter in 85 percent of samples, power from 25 to 100 percent and a little spin, run resolveShot with real physics and rules, score it, keep the best. Right: scores, own coin pocketed +100, queen covered +150, queen uncovered -80, keeps the turn +40, opponent's coin -60, no contact -120, piece off the board -150, striker pocketed -200, plus a bonus for own coins near pockets and a penalty for the opponent's. Bottom: easy 64 tries, 3.5 degrees aim noise, 12 percent power noise, about 0.15 seconds; medium 400 tries, 1.2 degrees, 5 percent, about 0.6 seconds; hard 1,500 tries, 0.2 degrees, 1.5 percent, about 2.2 seconds." >}}

For each eligible target coin (plus the red queen), the bot constructs three geometric aim rays from random baseline positions: a direct hit, a pool-style "ghost ball" cut angle aligned with each of the four corner pockets, and single-rail bank shots aimed at the coin's mirror reflection across each cushion. From there, it samples hundreds of noisy variations in angle, power, and spin, runs every candidate through `resolveShot()` (full continuous physics + ICF turn/foul scoring), and ranks the final board layout, rewarding not just pocketed coins and covered queens, but also positional proximity to pockets so it doesn't pot an easy piece while leaving three hangers for you.

Scaling difficulty simply varies the sample budget and post-selection aim jitter: **Easy** runs 64 simulations (`~0.15 s`) with `3.5°` of aim noise, **Medium** runs 400 (`~0.6 s`), and **Hard** runs 1,500 full breaks (`~2.2 s`) with a surgical `0.2°` of jitter. Everything executes inside a background Web Worker so 60 fps rendering never stutters, padded to a minimum `0.9 s` pause so Easy doesn't fire instantaneously. (One minor divergence from the written spec: instead of aborting after a 4-second wall-clock timeout with its best candidate so far, the worker falls back to a fast Easy-budget search if time runs short.)

## Playable at midnight, unpleasant by morning

Here is what that midnight v1 milestone actually looked like on screen:

{{< figure src="/img/carrom/first-menu.jpg" class="wide" alt="The first build's menu, a dark card floating over a wooden carrom board on a black background. Small caps text reads The polished game, then Carrom, then Nine coins, one queen, and a very steady hand. Buttons for White or Black, Easy, Medium or Hard, and a gold Break the formation button." caption="August 4 at 00:07. Functional physics and rules underneath; a tagline writing checks the visuals couldn't cash." >}}

Mechanically it played a completely legal game of carrom, and visually it screamed programmer prototype. Two nights later I opened session two by writing a dedicated **Polish Spec** whose very first sentence pulled no punches: *"The v1 build plays correctly but presents badly."* It cataloged one hard UI soft-lock, one nauseating camera transition, stretched procedural wood textures, and a complete visual overhaul, all governed by one strict rule: **`src/engine/` was off-limits.** Every single fix had to happen purely in presentation and state glue while keeping all existing engine tests untouched.

**The main menu that vanished forever.** Quitting an active match left you staring at an empty 3D board with no title overlay and no way to start another game. The culprit was nested Framer Motion exit lifecycles: the top-level screen router wrapped the title menu and game view inside `<AnimatePresence mode="wait">`, which blocks mounting the incoming screen until the outgoing screen finishes its exit transition. Clicking *Quit* simultaneously cleared match state and tore down child HUD panels, coin trays, and score modals that *each* contained their own nested `<AnimatePresence>` wrappers. Unmounted mid-exit, those inner components never fired their completion callbacks, leaving the outer router waiting forever. (Interestingly, the polish spec initially guessed a missing `motion.div` wrapper was to blame; instrumenting the DOM transition in Playwright disproved that hunch by catching the outer animation finishing while the node stayed orphaned, and the agent dutifully updated both the code and the root-cause note in the spec.) That same pass also caught an async race right beside it: quitting mid-bot-turn and starting a new game where the bot broke first allowed the stale Web Worker search from match #1 to resolve and fire a phantom shot onto match #2's board, fixed cleanly with a monotonically incrementing match-generation counter.

**Curing the 180-degree overhead camera flip.** In v1, switching turns linearly interpolated (`lerp`) the camera position vector from `(0, 0.78, +0.95)` on your edge of the table straight across to `(0, 0.78, -0.95)` on the bot's edge while keeping `camera.lookAt(0, 0, 0)` locked on the center rosette. Halfway through that straight line, the camera passes directly through `(0, 0.78, 0)` straight above the origin, causing the up-vector of `lookAt` to whip 180 degrees in a split second! The polish spec called it *"nauseating"*, which was generous.

{{< figure src="/img/carrom/camera.svg" class="wide" alt="Side-view diagram of the camera fix. Left, lerp the position vector: five camera positions along a straight horizontal line above the board, each with an arrow pointing at the board centre, and the middle one pointing straight down, where lookAt flips 180 degrees; the path runs from 0, 0.78, +0.95 to 0, 0.78, -0.95 every turn. Right, fixed angle, one number moves: the camera on a dashed arc 58 degrees above the board, moving only from a radius of 1.35 when idle to 1.22 when aiming. Note: playing black, the board turns 180 degrees, not you." >}}

The solution was realizing the camera should never switch sides at all. Instead, the camera stays anchored on your side of the table along a fixed `58°` elevation arc, gently dollying inward from radius `1.35` to `1.22` while you pull back a shot (plus optional drag-to-orbit and scroll zoom). If you choose to play Black instead of White, the renderer simply rotates the 3D board group by `180°` so your baseline always sits at the bottom of your screen, paired with round-trip coordinate unit tests converting world raycasts back into board space (*"exactly the kind of sign error that silently inverts aiming without throwing"*, as the spec warned).

**Procedural wood grain and real corner pockets.** Because the spec banned external image assets, every texture in the game is synthesized in code at load time: domain-warped Perlin/simplex noise for wood grain, Sobel-filtered heightmaps for surface normals, and crisp vector paths for board ink. Early v1 stretched a single wood material across unequal rail boxes (smearing the grain into diagonal zigzags) and faked pockets by placing flat black discs *on top* of the plywood:

{{< figure src="/img/carrom/rails.jpg" class="wide" alt="Three close-ups of the same board corner. First build: smeared zigzag grain on the rail and a flat black pocket disc sitting on the surface. Polish pass: a mitred corner with grain running along each rail and a pocket cut into the surface. Today: lighter orange wood, a brass corner guard, a recessed pocket, and an ornamental flower pattern printed next to the pocket." caption="Evolution of one corner across three builds: from flat black disc on stretched wood to mitered hardwood, brass corner guards, and recessed pockets." >}}

Replacing the frame with four `45°` mitered rail meshes carrying uniform texel-density UVs aligned the wood grain naturally along every side, while CSG/extruded holes gave the playing surface genuine recessed corner pockets, beveled turned wooden coins, and tournament-proportioned ink lines.

**Two wins from profiling real devices.** Testing on a `390 px` portrait iPhone screen revealed the side rails clipping off-screen because Three.js uses a vertical field of view that narrows horizontally on tall viewports; a tiny `fitScale` helper now pulls the camera back automatically whenever the board's horizontal span exceeds the viewport. Meanwhile, profiling startup showed `2048 × 2048` procedural texture generation blocking the main JS thread for **1.6 seconds** and starving the menu's entrance animation; capping procedural maps at `1024 × 1024` eliminated the stutter with zero visible loss in sharpness:

{{< figure src="/img/carrom/phone.jpg" width="560" alt="Two phone screenshots side by side. Left: the title screen in portrait, with the board tilted at an angle as it orbits and the Carrom wordmark, coin and opponent choices and a gold Start button at the bottom. Right: a match in portrait, with the whole board fitted to the width, a compact bar at the top reading Your turn, You 9, Opp 9 with reset and close buttons, and the striker in its ring on the near baseline." caption="Running on a 390-pixel-wide mobile viewport, where `fitScale` automatically backs the camera out to keep all four rails framed." >}}

## Chasing the last 10% of tabletop realism

Fifty minutes after landing the structural polish pass, we restyled the scene around classic Indian tabletop cues: rich green baize cloth beneath the board, warm honey-toned plywood printed with traditional corner florets, double baseline circles, and a central lotus rosette, lathe-grooved wooden coins, a deep maroon striker inlaid with a gold starburst, and a single tapered power/direction arrow in place of the clumsy HUD progress bar:

{{< figure src="/img/carrom/evolution.jpg" class="wide" alt="Four screenshots of the same moment, aiming the first shot, in a two by two grid. Aug 4 00:07, first build: dark background, dark wooden frame, a thin cyan aim line from a glowing white striker to the pack, and a Power 78 percent label. Aug 5 23:41, polish pass: brown room, the same layout with a power meter bar. Aug 6 00:31, restyle: bright green felt, lighter board with printed ornaments, a maroon striker and a short orange arrow. Aug 16, today: softer green, a brass-cornered board, a longer tapered arrow, and a slider track under the baseline." caption="Aiming the exact same opening shot across four iterations. Not a single line of `src/engine/` changed between panel 1 and panel 4." >}}

One subtle usability win from that pass: whenever it is your turn to shoot, your assigned coins gently pulse with a warm emissive highlight so you never hesitate over whether you are shooting White or Black. Because every coin of the same color shares one Three.js material instance, animating that pulse updates a single scalar uniform per frame rather than spawning extra highlight meshes.

{{< figure src="/img/carrom/closeup.jpg" width="400" alt="Close-up of the racked coins inside the centre circle, cream and black coins with turned rims around the red queen, and below them the maroon striker with a gold star, a translucent ring around it, and a tapered orange arrow pointing up at the pack." caption="Up close on the racked pack and the tapered aim arrow, whose length and warmth scale continuously with draw power." >}}

An August 15 visual audit cleaned up four subtle lighting defects that only show up when you stare closely at screenshots:

- **Noisy background baize.** Because green felt fills most of the viewport around the board, `±30%` procedural color noise looked distracting; taming variance down to `±9%` let the wooden board take center stage.
- **Sliced corner shadows.** Tightening the directional light's orthographic shadow frustum to `±0.5 m` during the polish pass had accidentally clipped the board's corners whenever rotated diagonally (half the diagonal of the outer frame is `0.61 m`).
- **Floating-board syndrome.** Because a `2 cm`-thick board casts almost its entire directional shadow straight underneath itself, the frame looked pasted onto the green felt until we added a soft ambient contact-shadow decal around its base.
- **Pitch-black brass corners.** Pure metallic PBR (`metalness: 1.0`) zeroes out diffuse reflection completely, causing whichever two brass corner guards faced the dark upper hemisphere of the room environment to render almost jet black; pulling `metalness` back to `0.72` kept all four corners reading clearly as warm brass.

## Teaching the bot to telegraph its intent

Even with a one-second "thinking" delay, playing against the AI had a major readability problem: the bot silently picked a shot inside its Web Worker, and out of nowhere the striker exploded into the pack. You could never tell afterward whether a dramatic cross-board pocket was an intentional bank shot or pure luck.

To make the opponent legible, we taught the bot to *act out* its aiming routine on the board before releasing the striker. Once the worker chooses its winning `(offset, angle, power, spin)`, a 1.5-second choreographed animation drives the exact same aim-state store that human mouse drags write to: sliding the bot's striker along the far baseline, swinging the aim arrow onto the target line, and pulling back power, requiring zero special-case rendering code:

{{< figure src="/img/carrom/telegraph.jpg" class="wide" alt="The board mid-game from the player's side. On the far baseline the bot's maroon striker sits inside a translucent ring with a slider track behind it, and a brown arrow with an orange tip points from the striker down toward a group of coins near the centre rosette." caption="Watching the bot line up a shot from across the table, complete with its baseline position knob and power arrow." >}}

{{< figure src="/img/carrom/telegraph.svg" class="wide" alt="Chart of the bot's 1.5 second telegraph. Phases: slide 0.42 seconds, swing 0.5, wind 0.42, hold 0.16. Position rises along a smoothstep curve during the slide and then holds. Aim angle stays flat, then rises during the swing, carrying slightly past its final value before settling. Power stays at zero, then rises slowly then quickly during the wind, holds, and the shot is released at 1.5 seconds." >}}

Because that choreography is implemented as a pure function of elapsed time (`telegraphAim(t)`), its motion curves are unit-tested right alongside the physics. The inline comments read like an animator's dope sheet: `smoothstep` ensures zero velocity at start and stop (*"what makes a move read as deliberate"*), a tiny ~2% damped sine overshoot during the angular swing *"stops it reading as a machine snapping to an answer"*, and quadratic ease-in on power mimics *"the shape of a hand winding up against a spring"*.

That same commit turned the title screen backdrop into a live arcade attract loop where two bots play full games against each other and automatically re-rack upon completion (catching two visual state-sync bugs in the process: clearing lingering post-shot playback buffers so the previous turn's striker never sat ghosted beside the new turn's ring, and unifying the `"striker is placed"` predicate between the 3D striker mesh and the aim arrow).

{{< figure src="/img/carrom/attract.jpg" class="wide" alt="The title screen a few seconds later. The board has rotated to a diagonal on the green felt, and the coins are scattered from a bot-versus-bot game in progress, with the striker near the centre. The Carrom wordmark and setup controls sit along the bottom." caption="Five seconds into the title screen's attract mode, just after the bots break the pack." >}}

## Untangling backward thumb shots and baseline sliding

Our final commit on August 16 fixed a genuine carrom rules blind spot plus an overloaded touch gesture:

1. **Allowing backward rebound shots.** Early aiming logic clamped backward drag angles flat against the horizontal baseline on the assumption that shooting backward would fire off the table. In real carrom, however, your baseline sits `8.3 cm` *inside* your near cushion, meaning firing sharply backward off your own near rail to kick a coin behind your baseline ("thumbing") is a staple tactical shot! Removing the hemisphere clamp (and adding a full `360°` sweep test) unlocked proper back-rail rebounds.
2. **Separating baseline placement from aiming.** Originally, dragging the striker horizontally slid it along the baseline while dragging backward aimed it, forcing a heuristic threshold to guess which gesture you intended (so any slight diagonal wobble mid-aim accidentally nudged your striker sideways right before launch!). Splitting placement onto a dedicated slider knob below the baseline (which halts cleanly against obstructing coins instead of teleporting past them) left dragging the striker itself 100% dedicated to aiming and power, verified in Playwright by asserting that lateral drags hold baseline offset at `0.0` across the entire stroke.

## What I'm carrying into the next game

Today the entire repository sits at roughly 4,300 lines of application TypeScript backed by 2,500 lines of test code (283 passing tests across 28 suites), downloading zero external `.png`, `.glb`, or `.mp3` assets.

What stuck with me most is the stark divide between the two halves of development. Deterministic 2D rigid-body physics, official ICF foul/queen-cover rules, and a strong Monte Carlo bot came together in **140 minutes** on night one because every invariant could be stated mathematically up front and enforced by an adversarial reviewer subagent: kinetic energy strictly decreases, fast discs never tunnel, identical inputs emit identical frames.

Everything that turned a working prototype into a game worth playing lived on the human side of the screen: noticing that an overhead camera flip turns your stomach, spotting clipped shadow corners and pitch-black brass reflections, realizing a silent bot feels robotic until its arrow overshoots by two percent, and feeling an overloaded drag gesture slip under your thumb. Whenever one of those human observations surfaced, we translated it into a deterministic unit or Playwright test before closing the commit, letting the agents guard the math once human eyes found what felt off.
