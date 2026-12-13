+++
title = "Carrom: The Physics Took an Evening, the Feel Took Two Weeks"
date = "2026-08-16"
thumbnail = "/img/carrom/hero.jpg"
author = "Archit"
description = "Building a 3D carrom game for the browser with Claude Code. A deterministic physics engine and a bot were done in one evening and never changed again. Everything after that was the camera, the wood grain, a menu that wouldn't come back, and teaching the bot to look like it was aiming."
tags = ["carrom", "game", "physics", "three.js", "react-three-fiber", "ai-agents", "dev-log"]
+++

Carrom is played on a square wooden board with a pocket in each corner: nine white coins, nine black ones, a red queen in the middle, and a heavier disc called the striker that you flick with one finger from a line near your edge. The board is powdered so the coins slide, and a good flick sends a coin off a cushion and into a pocket at the far end.

I wanted one in the browser, against a bot, that felt right. So in August I built [carrom.archit.xyz](https://carrom.archit.xyz) with Claude Code. The code is on [GitHub](https://github.com/arkits/carrom).

{{< figure src="/img/carrom/hero.jpg" class="wide" alt="The title screen. A wooden carrom board in perspective on a green baize table, with the coins racked in the centre circle, the maroon striker with a gold star in front of them, and printed corner ornaments. Bottom left, a serif Carrom wordmark with choices for your coins, White or Black, and the opponent, Easy, Medium or Hard. Bottom right, a gold Start button." caption="The title screen today. Behind the menu the bot plays itself on a slow orbit." >}}

Looking back through the repository to write this up, the history splits cleanly in two. The first evening produced everything a test can check: the physics, the rules, the bot, and a renderer drawing all of it. That code was finished by midnight, and the engine hasn't been touched since. Every commit after that is about something a test can't check: whether the camera makes you feel sick, whether the wood looks like wood, whether you can tell what the bot is about to do. That second half took longer, and it's what made the game worth playing.

## The plan came before the code

{{< figure src="/img/carrom/timeline.svg" class="wide" alt="Timeline of all 37 non-merge commits. Aug 3 night: 23 commits in 2 hours 21 minutes, from the spec at 21:46 and the plan at 22:10, through physics done at 22:59 and the first 3D frame at 23:41, to playable at 00:07. Aug 5 night: 12 commits in 2 hours 6 minutes, a polish spec, a menu bug fix, a graphics pass and a restyle. Aug 15 and 16: two commits, the attract loop with a telegraphed bot, and a backward aim fix." >}}

The first commit isn't code. It's a 369-line design spec, written with Claude and approved before anything else happened. It picks the rules (simplified International Carrom Federation singles), the input (a two-stage slingshot), the camera, and how the code is layered, and it lists what v1 leaves out: doubles, match scoring, pass-and-play, online play. The second commit is a 5,446-line implementation plan that breaks the spec into 17 tasks, each with its tests written out.

Then the build ran as a loop. A fresh subagent implemented one task, test first. A second subagent reviewed the diff against the plan. Findings went back to an implementer until the reviewer approved, and a ledger file recorded each round. The ledger is still in the repo, and it's the most interesting file in it. I'll come back to it.

Twenty-one commits later, at seven minutes past midnight, the game was playable.

## One function in the middle

The spec's main design decision is that the whole game turns on one pure function:

```ts
simulate(state: BoardState, shot: Shot): SimulationResult
// SimulationResult = { frames: Frame[], events: PhysicsEvent[], final: BoardState }
```

A `Shot` is four numbers: where on the baseline, which direction, how hard, and how much spin. The engine directory is plain TypeScript with no React, no Three.js and no DOM, and the spec bans `Math.random`, `Date.now` and iteration over unordered collections inside it. Given the same board and the same shot, `simulate` returns byte-identical output. I checked by running a full-power break twice and comparing the JSON.

{{< figure src="/img/carrom/layers.svg" class="wide" alt="Architecture diagram. You drag the striker and release, which produces a shot of four numbers. The engine, pure TypeScript, runs simulate with the board and shot, producing frames, events and a final board. These go into the Zustand store, the only bridge. The React Three Fiber renderer reads frame N and lifts x and y into 3D. Audio is driven by impact energy. The bot, in a Web Worker, calls the same simulate function 64, 400 or 1,500 times and keeps the best shot." >}}

That one rule pays for itself three times. The physics can be tested in Node without a browser. The bot can try candidate shots on the real engine instead of an approximation that drifts away from it. And if I ever add online play, two clients only have to send each other four numbers per turn.

The renderer is a projection. It reads frame N from the store, maps each `(x, y)` to `(x, height, y)` and draws it. It never computes a position.

## Solve for the time

The physics is the part I was most curious about, because carrom is fast. A hard flick launches the striker at about 4 m/s. The usual game-loop approach moves everything a little each frame and then checks for overlaps. At 60 frames a second the striker moves 6.7 cm per frame, which is more than two coin diameters, and a coin sitting just off the striker's line can land between two samples:

{{< figure src="/img/carrom/tunnel.svg" class="wide" alt="Two panels drawn to scale. Left, step and check at one sixtieth of a second: five striker positions 6.7 centimetres apart along a line, and a coin just above the line between the second and third positions, never overlapped, so the striker tunnels through it. Right, exact time of impact: the same line, but solving the quadratic for when the discs touch puts the striker in contact with the coin 0.0019 seconds after frame n+1, and the coin is knocked away." >}}

So the engine doesn't sample. For every pair of discs it solves `|p + v·t| = r₁ + r₂` for the smallest `t`, which is a quadratic, and does the same for each disc against each cushion. It advances every body to the earliest of those times, resolves that one impulse, and looks again, until the 1/240 s substep is used up. Contacts are found by solving for when they happen, so a fast striker can't pass through anything.

Friction is the second thing the spec is specific about. A coin on a powdered board loses speed at a constant rate (Coulomb friction, deceleration μg), so it slides and then stops. Games often multiply velocity by something like 0.98 every frame instead, which makes things ease out gently the way a CSS transition does. A coin that eases out doesn't look like carrom.

Here is a real break from the engine, a full-power shot straight up the middle:

{{< figure src="/img/carrom/break-paths.svg" class="wide" alt="Top-down plot of the board with the paths of all 20 pieces during one break. The striker, orange, travels straight up from the baseline into the pack and stops near the centre. White and black coins fan out in straight segments, bouncing off cushions, and the red queen moves only a short way. Notes: 4.0 metres per second launch, contact at 0.049 seconds, 51 collisions, 25 cushion bounces, all asleep at 2.15 seconds, byte-identical on a second run, about 2 milliseconds per simulate call." >}}

{{< figure src="/img/carrom/speed.svg" class="wide" alt="Line chart of speed against time for the same break. The striker, orange, drops from 4 metres per second to about 0.37 at the first impact, then falls along a straight line, gets a small bump from a later collision, and stops at about 1.1 seconds. A white coin, blue, jumps to 0.75 metres per second, falls in straight segments with several sudden changes at collisions, and stops at about 1.7 seconds. A dashed grey exponential curve shows the gentler ease-out that per-frame damping would give." >}}

Every segment between impacts is a straight line. The striker loses 0.44 m/s every second and a coin loses 0.54, because the striker's friction coefficient is a bit lower. All the tuning lives in one file, `constants.ts`, in SI units: a 73.7 cm playing surface, 3.02 cm coins at 5.5 g, a 4.13 cm striker at 15 g, restitution of 0.92 between coins and 0.70 off the cushions. Changing how the game feels means editing numbers, not hunting for magic numbers in the render code.

## What the reviewers caught

The ledger, `.superpowers/sdd/2026-08-03-carrom-3d/progress.md`, records every review round, and the physics tasks have the best entries.

Task 4 was collision response, code taken from the plan. The reviewer rejected it. The spin term in the contact velocity had its sign flipped, so every coin-to-coin collision *added* energy, a kinetic energy ratio of 1.0061 where it has to be below 1. Left alone, a long rally of collisions would speed up instead of dying down. The test that should have caught it only asserted that spin was `not.toBe(0)`, which a wrong sign passes. Because this meant deviating from the plan, the agent stopped and asked me, and I ruled that the reviewer wins. The fix commit, `b7566e2`, corrects the sign and strengthens the test to check the sign and strict energy loss. The ratio after the fix was 0.934.

Task 5 was the simulation loop, and its "does not tunnel" test was useless. The reviewer showed that a naive stepper with no time-of-impact solve passed it 25 times out of 25: the striker went through the coin, bounced off a cushion, and hit it later, which satisfied the assertion. The rewritten test checks that the *first* collision is striker against target, within one substep of the direct-path time. The ledger adds that this was "independently re-verified: stubbing pairTOI->null makes it fail at angle 0.00. Test is load-bearing."

Task 6 had a subtler one. The fix for "a coin returned to the centre could be placed inside a pocket" was correct, but its regression test passed with the fix reverted. Other coins in the test blocked their neighbours, so the search never reached the bad spot. The next round replaced it with a black-box test and showed it failing without the fix.

Each of these is a test that looked fine and proved nothing. A human reviewer skimming the diff would probably have approved all three. The thing I'd take from it is the habit the reviewer applied: break the code on purpose and make sure the test notices.

## A bot that only knows physics

The bot doesn't know any carrom. It knows how to guess and how to run the engine.

{{< figure src="/img/carrom/bot.svg" class="wide" alt="Bot diagram. Left: a board with a striker on the baseline and a white coin, with three kinds of candidate aim line, direct at the coin, at the ghost-ball position that sends the coin to a pocket, and at the coin's mirror image in a cushion. Middle: repeat N times, pick a random baseline position, a candidate line with up to 3 degrees of jitter in 85 percent of samples, power from 25 to 100 percent and a little spin, run resolveShot with real physics and rules, score it, keep the best. Right: scores, own coin pocketed +100, queen covered +150, queen uncovered -80, keeps the turn +40, opponent's coin -60, no contact -120, piece off the board -150, striker pocketed -200, plus a bonus for own coins near pockets and a penalty for the opponent's. Bottom: easy 64 tries, 3.5 degrees aim noise, 12 percent power noise, about 0.15 seconds; medium 400 tries, 1.2 degrees, 5 percent, about 0.6 seconds; hard 1,500 tries, 0.2 degrees, 1.5 percent, about 2.2 seconds." >}}

For each of its own coins and the queen, the search builds candidate lines: straight at the coin, at the "ghost ball" spot that would send the coin toward each of the four pockets, and at the coin's mirror image in each cushion for bank shots. Then it samples a few hundred shots biased toward those lines, plays each one through the real engine and rules, and scores the resulting board. The score includes where the coins end up, not only what was pocketed. Without that, the bot would pot one coin and leave the board set up for you.

Difficulty is the number of tries plus noise added to the winning shot afterwards. On the opening board, easy searches for 0.15 s, medium 0.6 s and hard 2.2 s on my laptop. The search runs in a Web Worker so the page never stalls, and the bot always takes at least 0.9 s so it feels like an opponent thinking. One small gap between spec and code: the spec says that after 4 seconds the bot plays its best shot so far. The code runs a quick easy-tier search instead.

## Playable at midnight, but not good

Here's what the first build looked like:

{{< figure src="/img/carrom/first-menu.jpg" class="wide" alt="The first build's menu, a dark card floating over a wooden carrom board on a black background. Small caps text reads The polished game, then Carrom, then Nine coins, one queen, and a very steady hand. Buttons for White or Black, Easy, Medium or Hard, and a gold Break the formation button." caption="The first build, at 00:07 on August 4. It worked. The tagline is better than the game was." >}}

It played correctly and it looked like a tech demo. Two days later, the second session began with another spec, the polish spec. Its opening line is blunt: "The v1 build plays correctly but presents badly." It listed one blocking bug, one motion-sickness problem, one texture defect, and a redesign of everything you see. It also set a rule for itself: no changes to `src/engine/`. Any fix that seemed to need an engine change was a design error to solve in the renderer. The engine tests had to keep passing unmodified, and they did.

**The menu that never came back.** Leaving a match left you on an empty board with no menu, and the app never recovered. The two screens were wrapped in one Framer Motion `AnimatePresence` in `mode="wait"`, which holds the incoming screen until the outgoing one finishes its exit animation. Quitting cleared the match, which unmounted the HUD, trays and result panel at the same moment, and each of those had its own nested `AnimatePresence`. Torn out mid-exit, they never reported finishing, so the outer one waited forever. The polish spec's first explanation was a different one, a missing `motion` wrapper. Instrumenting the transition with Playwright showed the wrapper's own animation completing while the node stayed stuck. The fix commit corrected the root cause in the spec and the plan as well as in the code, which is a nice habit.

The same pass found a race next to it. Quit while the bot is thinking, start a new match where the bot moves first, and the old search could finish and play a shot computed for the old board into the new match. A match generation counter fixed it: capture it before the await, check it before committing the shot.

**The camera.** In the first build, a turn change slid the camera from your side of the board to the bot's in a straight line, always looking at the centre. Halfway along that line the camera is directly above the board, so the view direction flips 180° in a fraction of a second. The polish spec's word for it is "nauseating", and it was right.

{{< figure src="/img/carrom/camera.svg" class="wide" alt="Side-view diagram of the camera fix. Left, lerp the position vector: five camera positions along a straight horizontal line above the board, each with an arrow pointing at the board centre, and the middle one pointing straight down, where lookAt flips 180 degrees; the path runs from 0, 0.78, +0.95 to 0, 0.78, -0.95 every turn. Right, fixed angle, one number moves: the camera on a dashed arc 58 degrees above the board, moving only from a radius of 1.35 when idle to 1.22 when aiming. Note: playing black, the board turns 180 degrees, not you." >}}

The fix is a camera that never changes sides. It sits on a sphere around the board and its only automatic movement is a small dolly, from 1.35 to 1.22, while you aim. If you play black, the board group rotates 180° in the renderer instead, so your baseline is always the near edge. That flip meant converting pointer hits from world space back to board space, "exactly the kind of sign error that silently inverts aiming without throwing," says the spec, so it got its own round-trip tests. A commit twenty minutes after the merge raised the default angle from 37° to 58° and let you orbit by dragging the table around the board. Scroll zoom and a reset-view button came later.

**The wood.** All textures in this game are generated in code. The spec ruled out image files, so the wood grain is domain-warped noise, the normal maps come from a Sobel filter over the height field, and the board markings are drawn as vectors. In the first build, one wood material was stretched over four rails with very different proportions, which smeared the grain into zigzags and left a seam at every corner. The pockets were dark cylinders sitting on top of the surface.

{{< figure src="/img/carrom/rails.jpg" class="wide" alt="Three close-ups of the same board corner. First build: smeared zigzag grain on the rail and a flat black pocket disc sitting on the surface. Polish pass: a mitred corner with grain running along each rail and a pocket cut into the surface. Today: lighter orange wood, a brass corner guard, a recessed pocket, and an ornamental flower pattern printed next to the pocket." caption="One corner, three versions." >}}

The rails became four mitred pieces meeting at 45°, each with UVs authored so the grain runs along it at the same texel density. The playing surface became a shape with four real holes cut out of it. The coins are lathed with a bevel, and the markings were redrawn at ICF proportions as thin inked lines.

**Two fixes that came from measuring.** Portrait phones cropped the side rails, because the field of view is vertical and the horizontal view narrows with the aspect ratio. A `fitScale` function now pulls the camera back only when the board wouldn't fit. And the menu stuttered on load. Generating the textures at 2048 pixels cost a measured 1.6 s of blocking main-thread work, which starved the entrance animation, so they're capped at 1024.

{{< figure src="/img/carrom/phone.jpg" width="560" alt="Two phone screenshots side by side. Left: the title screen in portrait, with the board tilted at an angle as it orbits and the Carrom wordmark, coin and opponent choices and a gold Start button at the bottom. Right: a match in portrait, with the whole board fitted to the width, a compact bar at the top reading Your turn, You 9, Opp 9 with reset and close buttons, and the striker in its ring on the near baseline." caption="On a 390-pixel-wide phone. The board fits because the camera backs off until it does." >}}

## Then it started to look like carrom

Fifty minutes after the polish merge came "restyle to the reference mock": green baize under the board, a lighter board with the ornaments real boards have (corner flowers, double circles at the ends of the baselines, a rosette in the centre), coins with turned grooves, and a maroon striker with a gold starburst. A tapered arrow that shows direction and power replaced the dashed aim line and the power meter.

{{< figure src="/img/carrom/evolution.jpg" class="wide" alt="Four screenshots of the same moment, aiming the first shot, in a two by two grid. Aug 4 00:07, first build: dark background, dark wooden frame, a thin cyan aim line from a glowing white striker to the pack, and a Power 78 percent label. Aug 5 23:41, polish pass: brown room, the same layout with a power meter bar. Aug 6 00:31, restyle: bright green felt, lighter board with printed ornaments, a maroon striker and a short orange arrow. Aug 16, today: softer green, a brass-cornered board, a longer tapered arrow, and a slider track under the baseline." caption="The same shot across the four versions. The engine underneath is identical in all four." >}}

One detail I like from that commit: during your turn your own coins pulse with a warm glow, so it's obvious which ones are yours. All coins of one colour share a single material, so the pulse costs one value per frame, not a highlight mesh per coin.

{{< figure src="/img/carrom/closeup.jpg" width="400" alt="Close-up of the racked coins inside the centre circle, cream and black coins with turned rims around the red queen, and below them the maroon striker with a gold star, a translucent ring around it, and a tapered orange arrow pointing up at the pack." caption="The aim arrow grows with power. Behind it, the racked pack." >}}

The commit on August 15 continued the graphics work, and its message reads like a list of things that only turn up in screenshots. The felt was too busy, since it fills every pixel around the board, so its colour variance went from ±30% to ±9%. The board's shadow was sliced off along a line across the table. The shadow camera covered ±0.5 m in light space, but the board's diagonal half-width is 0.61 m, so the corners fell outside the shadow map. The polish pass had caused that one: it "tightened" the frustum from ±0.6 to ±0.5 to spend shadow resolution where it mattered. A 2 cm slab casts almost all of its shadow directly beneath itself, so the board also looked pasted onto the felt until it got a soft contact-shadow decal. The brass corner guards are held at metalness 0.72 because at 1.0 there's no diffuse term, and the two guards that reflect the dark part of the environment turned almost black.

## Making the bot readable

Even with a thinking delay, the bot had a problem. It picked a shot, the board exploded, and you had no idea what it had been trying to do. Was that a bank shot or a mistake?

The fix was to have the bot perform its shot. Before the physics runs, the bot's striker slides along the baseline, the aim swings onto the line, and the power winds up, using the same aim state a human drag writes, so the ring and the arrow show it with no extra rendering code.

{{< figure src="/img/carrom/telegraph.jpg" class="wide" alt="The board mid-game from the player's side. On the far baseline the bot's maroon striker sits inside a translucent ring with a slider track behind it, and a brown arrow with an orange tip points from the striker down toward a group of coins near the centre rosette." caption="The bot lining up a shot from the far side. The slider knob behind its baseline shows where it chose to place the striker." >}}

{{< figure src="/img/carrom/telegraph.svg" class="wide" alt="Chart of the bot's 1.5 second telegraph. Phases: slide 0.42 seconds, swing 0.5, wind 0.42, hold 0.16. Position rises along a smoothstep curve during the slide and then holds. Aim angle stays flat, then rises during the swing, carrying slightly past its final value before settling. Power stays at zero, then rises slowly then quickly during the wind, holds, and the shot is released at 1.5 seconds." >}}

The timeline is a pure function of elapsed time, `telegraphAim`, so it's tested without a browser. Its comments are about how people read motion: "Smoothstep: zero velocity at both ends, which is what makes a move read as deliberate." "The small overshoot on the swing is what stops it reading as a machine snapping to an answer." Ease-in on the power is "the shape of a hand winding up against a spring." The overshoot constant is 0.16, but multiplied by a sine across the swing it ends up only about 2% past the line. That's enough to be visible without looking like a wobble.

The same commit turned the title screen into an attract loop. A bot-against-bot game plays behind the menu and re-racks itself when it ends, and the menu moved to the bottom edge so the table stays in view.

{{< figure src="/img/carrom/attract.jpg" class="wide" alt="The title screen a few seconds later. The board has rotated to a diagonal on the green felt, and the coins are scattered from a bot-versus-bot game in progress, with the striker near the centre. The Carrom wordmark and setup controls sit along the bottom." caption="Same screen, a few seconds in. The bots have broken the pack." >}}

That commit also fixed a bug you could only see on screen. The frames still held the striker after a shot, but the rules take the striker off the board after every stroke. Keeping old frames on screen left the last stroke's striker stranded next to the next stroke's ghost. Now only a running playback drives the pieces. Similarly, the striker mesh and the aim arrow each decided separately whether a striker was "up", and when they disagreed the bot's telegraph drew an arrow and a ring around nothing. One shared rule fixed that.

## The last fix

The last commit, on August 16, fixed a rule I hadn't noticed was wrong. You couldn't aim backwards. The aiming code flattened any backward direction onto the horizontal, reasoning that it would fire the striker off the board. But the baseline sits 8.3 cm inside the near cushion, so a backward shot is a rebound off that cushion, and in real carrom it's a legitimate shot. A test now sweeps the full circle to prove every heading can be reached.

The same commit separated two gestures that had been sharing one control. Placing the striker and aiming it were both done by dragging the striker, and the code guessed which you meant from the direction you pulled. Any sideways movement in a stroke nudged the striker along the baseline on its way to firing. Now the striker only aims, and a track behind the baseline carries a knob that moves it. If you drag the knob to a spot another coin blocks, it stops against the obstruction rather than jumping past. The commit message describes how it was checked: record the store's aim value through each gesture in a real browser. A backward pull now reads −π/2, and a sideways pull stays at 0 for the whole drag.

## What I'd take from it

The game is 4,300 lines of TypeScript plus 2,500 lines of tests, with 283 tests across 28 files, all passing. No images or audio files ship with it: every texture is generated when the page loads and every sound is synthesized from collision energy.

The thing I keep coming back to is how the time split. The physics engine, the rules, and the bot were finished in the first two and a half hours, by an agent working through a detailed plan with a second agent checking each step. The engine directory hasn't changed since. That part went fast because it could be specified up front and checked by tests: energy goes down, nothing tunnels, the same shot gives the same frames.

Everything after that was things a test can't tell you. The camera passing overhead, grain smeared across a rail, a shadow cut off at the corners, a bot whose shots you couldn't follow, a gesture that did two things. Every one of those was found by someone looking at the game and saying "that's off." The repeated pattern I see in the commit messages is that each of those observations was turned into something testable before it was fixed. The camera pose became a pure function with a test that no two poses differ by more than 0.15. The telegraph became a pure timeline. The aim became a full-circle sweep.

If I were starting another game, I'd keep that split on purpose. Put the rules and the physics behind one deterministic function and let the agent build that part from a spec. Then save the hours for playing it and looking at the screen.
