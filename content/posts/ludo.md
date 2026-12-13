+++
title = "Ludo, Three Times Over"
date = "2026-07-27"
thumbnail = "/img/ludo/valid-moves.jpg"
author = "Archit"
description = "A multiplayer Ludo game built in three sittings over eight months. A Socket.io server that lasted three days, a move to Convex, a WebGL board, a code review that found the security holes, and a Telegram version written in a day."
tags = ["ludo", "game", "multiplayer", "convex", "threejs", "telegram", "ai-agents"]
+++

[Ludo](https://ludo.archit.xyz) is the classic four-player race game: four colors, one six-sided die, and four pawns per player trying to circle the board and make it home first. My version runs directly in a browser tab with no install and no sign-up: spin up a room, share the invite link with friends, fill any open seats with bots, and roll.

Across eight months, [arkits/ludo](https://github.com/arkits/ludo) accumulated just 41 commits, clustered into three distinct sprints: one week in December 2025, a two-day overhaul in mid-July 2026, and one marathon day at the end of July. Every sitting tore out and rebuilt a major layer of the stack: first the multiplayer backend, then the 2D board renderer, and finally the platform you launch games from. Remarkably, the core rules file survived all three eras intact.

{{< figure src="/img/ludo/valid-moves.jpg" class="wide" alt="The current Ludo game in a browser. A wooden table with a tilted 3D Ludo board. The red base in the top-left glows red, and its four pawns are lit up because the player has rolled a 6. Green, blue and yellow pawns are spread around the track. On the left, player cards for Archit and three bots and a move history. At the bottom, a die showing 6 and the text Move your token." caption="The game today, mid-match against three bots. Rolling a 6 lights up the active red base and highlights all four legal pawns." >}}

{{< figure src="/img/ludo/timeline.svg" class="wide" alt="Bar chart of commits per day. December 6 to 12, 2025: 3, 3, 0, 3, 9, 6, 1, annotated Socket.io server on the 6th, Convex on the 9th, and bots, history and PWA on the 10th. A seven-month gap. July 10 and 12, 2026: 5 and 1, annotated WebGL board and review. A two-week gap. July 27: 10, annotated Telegram." >}}

## Day one: an in-memory Socket.io server that lasted 72 hours

The opening commit on December 6 landed 13,700 lines across `client/` and `server/` directories (roughly 9,000 of which were package lockfiles). On the frontend sat React and Vite; on the backend sat a small Express and Socket.io server keeping every active room inside a single in-memory JavaScript `Map`:

```ts
export interface Player {
  id: string; // socket.id
  nickname: string;
  color: PlayerColor;
  tokens: Token[];
  isReady: boolean;
}
```

Clients emitted `roll-dice`, `move-token`, and `end-turn` WebSocket events, the Node process stepped the state through `ludoEngine.ts`, and Socket.io broadcast the updated room object back to connected browsers. To Socket.io's credit, we had live multiplayer running on day one:

{{< figure src="/img/ludo/day1.jpg" class="wide" alt="The first version of the game. A cream header reading LUDO ONLINE with Room K7QX2M, Copy Link and Leave Room buttons. On the left, white player cards for Archit and Bots 1 to 3. On the right, a flat SVG Ludo board with pastel bases, white circles holding the tokens, a few tokens on the track, and a die showing 4 below it." caption="December 6, reconstructed from that commit's React components against a staged match state. Notice the corner bases: the colored slot circles and the pawn tokens were positioned separately and didn't even line up." >}}

Look closely at that `id: string; // socket.id` comment, though, and you can already see why this architecture only survived three days. Tying player identity directly to an ephemeral WebSocket connection meant a two-second Wi-Fi hiccup on someone's phone stranded their old seat forever and reconnected them as an unrecognized spectator. Restarting or redeploying the Node process wiped every active match on the server, adding AI bots would have meant managing stateful `setTimeout` loops inside Node, and hosting required babysitting a separate stateful backend server alongside the static frontend.

## Day four: deleting the server for Convex

On December 9, I deleted the entire `server/` folder and replaced it with `convex/`: a database schema, pure rules helpers, transactional mutations, and a 676-line Cursor rules file teaching the coding agent Convex's idioms.

If you haven't used [Convex](https://convex.dev), it pairs a reactive document-relational database with server-side TypeScript functions. Subscribing to a query like `getRoom` automatically pushes fresh state to every connected browser whenever underlying rows change, while calling a mutation like `rollDiceMutation` executes as an ACID database transaction. Overnight, our entire custom WebSocket synchronization layer disappeared: clients never broadcast state, mutations simply update the `rooms` and `players` tables, and Convex handles fan-out automatically.

{{< figure src="/img/ludo/backend.svg" class="wide" alt="Two architectures side by side. Left, December 6: three browsers send roll-dice, move-token and end-turn events to a Node process holding a Map of rooms keyed by socket id, which emits state back. Downsides: a restart loses every game, a reconnect is a new player, bots need their own timers, a second process to deploy. Right, December 9: browsers call mutations (rollDice, moveToken, endTurn) which write the rooms and players tables, and a getRoom query re-runs on every write and pushes to every browser. A scheduler box loops back into the mutations as botPlay. Upsides: the room lives in a database, each mutation is a transaction, clients never broadcast, bots are a delayed mutation." >}}

Moving player identity from `socket.id` to a persistent random UUID stored in `localStorage` immediately solved Wi-Fi drops and page reloads. (It also quietly introduced an authorization hole where anyone who inspected room state could spoof your UUID, a flaw I wouldn't catch until July's security review.)

### Representing all of Ludo in 16 integers

At the center of the Convex backend sits `convex/gameLogic.ts`, a pure TypeScript module with zero database or network dependencies. Across a four-player table, the entire board position is just sixteen integers (four pawns per player, one integer per pawn):

```ts
position: number; // -1 = in home base, 0-51 = on main track,
                  // 52-57 = in home column (52-56 = squares, 57 = finished)
```

Squares `0` through `51` represent the shared outer loop in absolute coordinates, so square `20` refers to the exact same physical tile for all four players. Each color enters the outer loop at its own starting offset (`0`, `13`, `26`, or `39`) and peels off into its private home stretch one tile before completing a full lap. Because two different colors can never enter each other's home stretch, every player reuses positions `52` through `57` for their final corridor without ambiguity:

{{< figure src="/img/ludo/track.svg" class="wide" alt="A 15 by 15 Ludo board with every track square numbered 0 to 51 clockwise. Red's start square 0 is on the left arm, green's 13 on the top arm, yellow's 26 on the right arm and blue's 39 on the bottom arm. Safe squares 0, 8, 13, 21, 26, 34, 39 and 47 are outlined. Red's home column is numbered 52 to 56 down the top arm, with 57 at the centre. A legend explains -1 for the base, 0 to 51 for the loop, 52 to 56 for the home column and 57 for finished, and lists each colour's start square and the square after which it turns home: red 0 and 51, green 13 and 12, yellow 26 and 25, blue 39 and 38." >}}

Computing where a move lands in `calculateNewPosition` simply measures how many steps a pawn has traveled from its color's start square, adds the die roll, and diverts into `52..57` once it passes its turn-off tile (requiring an exact roll to hit `57`). Around that coordinate math, `getValidMoves` enforces classic tabletop rules in a few dozen lines: rolling a `6` to leave base, two friendly pawns forming an impassable blockade, no jumping friendly pieces inside the home column, capturing lone opponents back to `-1` everywhere except the eight starred safe squares, and forfeiting your turn after three consecutive sixes.

Every subsequent incarnation of the project (the 3D WebGL tabletop, the July security hardening, and the Telegram Mini App) plugged straight into `gameLogic.ts` without rewriting its state model.

### Bots as self-scheduling database mutations

On December 10 we added AI opponents, and Convex's built-in job scheduler made the architecture almost delightfully simple. Instead of running a background loop, a bot turn is just an internal database mutation (`botPlay`) that schedules itself in the future:

{{< figure src="/img/ludo/botturn.svg" class="wide" alt="A time axis. At 0 seconds a human moves: moveTokenMutation calls commitTurnChange and the next seat is a bot. runAfter 1500 leads to botPlay number 1 at 1.5 seconds, which sees hasRolledDice false, calls applyRollToRoom and schedules itself with runAfter 2000. At 3.5 seconds botPlay number 2 calls chooseBotMove, applies the move and commits the turn change, leading to the next bot. A side panel lists the bot's scores: finish a token plus 200, capture plus 100, leave the base plus 50, in home column 30 plus 5 per square, land on a safe square plus 10, progress on the loop half a point per square. Highest score wins, no lookahead, no fear of being captured." >}}

Whenever a human finishes a turn and the next seat belongs to a bot, `commitTurnChange` schedules `botPlay` 1.5 seconds ahead via `ctx.scheduler.runAfter(1500, ...)`. When `botPlay` wakes up and sees the die hasn't been rolled yet, it rolls the die, writes the roll to the database (so every browser watches the die tumble), and reschedules itself 2 seconds later. On its second wakeup, `chooseBotMove` evaluates legal moves with a simple greedy priority table (finishing a pawn at `+200` beats capturing an opponent at `+100`, which beats leaving base at `+50`, entering the home stretch, or stepping onto a safe star), applies the winner, and advances the turn (automatically chaining into the next bot if needed). Those multi-second pauses exist strictly for human readability; our earliest bots executed instantaneously, finishing three AI turns before you could blink.

Over the next two days we added a scrollable move-history log, spacebar-to-roll shortcuts, percentage-scaled responsive pawns, a PWA manifest, a CSS 3D tumbling die, and Vercel analytics, and then I didn't touch the repo for seven months:

{{< figure src="/img/ludo/dec-lobby.jpg" class="wide" alt="The December lobby. A torn-paper card on a brown background with a LUDO wordmark, the subtitle CLASSIC BOARD GAME, a description of the game, three emoji features for Roll and Move, 2-4 Players and Play Online, and two brown buttons: Create Room and Join Room." caption="The lobby on December 11, 2025." >}}

{{< figure src="/img/ludo/dec-game.jpg" class="wide" alt="The December game screen. A torn-paper header with the LUDO logo, a paper sidebar of player cards with BOT badges and a Move History list, and a flat SVG board with pastel bases, glossy tokens and a pink control strip at the bottom showing a die with 4 and the text Move your token." caption="The December 11 in-game view: functionally complete, visually still a flat SVG grid surrounded by paper cards." >}}

## Seven months later: replacing SVG with a 3D WebGL tabletop

When I reopened the repository on July 10 with Claude, the backend and rules still worked fine; the game just looked like an HTML web form with an SVG board pasted inside it.

Commit #1 that morning deleted 1,280 lines of old UI and CSS. Commit #2 was a crisp 92-line design spec written with Claude Fable 5 and approved before touching application code: replace the flat SVG board with a full-viewport WebGL tabletop scene, preserve a warm vintage board-game aesthetic, animate pawn hops, dice tosses, and turn handoffs, and leave `gameLogic.ts` and the Convex schema completely untouched. Just as helpfully, the spec made decisive scope cuts I might otherwise have over-engineered: keyframed dice tosses instead of a rigid-body physics engine, no 2D fallback renderer, and deriving all 3D world coordinates directly from the existing `600 × 600` coordinate table in `boardPositions.ts` so layout math existed in only one place.

From a 1,566-line implementation plan, Claude Sonnet 5 built the entire `react-three-fiber` tabletop in a single commit:

{{< figure src="/img/ludo/lobby.jpg" class="wide" alt="The current lobby. A dark wooden panel with brass screws. On the left, THE CLASSIC RACE HOME above a large gold LUDO wordmark, TABLETOP EDITION, four glossy red, blue, green and yellow pieces and a short description. On the right, Choose your seat, with Create Room and Join Room buttons." caption="The redesigned lobby, styled like an embossed wooden game-box lid." >}}

{{< figure src="/img/ludo/lounge.jpg" class="wide" alt="The waiting room, called Player Lounge. An invite code WT3EF5 in large gold letters with a Copy Invite Link button, a Your piece panel with the name Archit and four colour choices, a Players grid with Archit marked You and Host and Bots 1, 2 and 3, and a Start Game button across the bottom." caption="The Player Lounge waiting room after filling three open seats with bots." >}}

A few nice craft details landed in that 3D pass:

- **Procedural lathe-turned pawns.** Instead of shipping `.glb` mesh files, `Pawn.tsx` defines a 9-point 2D silhouette (base, waist, collar, neck, spherical head) and revolves it procedurally via `THREE.LatheGeometry`.
- **Tile-by-tile hopped paths.** Rather than sliding pawns diagonally across walls in a straight `lerp`, `tokenPath.ts` enumerates every intermediate track tile between the old and new positions (including the corner turn into the home stretch) so pawns hop square by square along `0.24 s` sine arcs, while captured pawns fly smoothly straight back to their home yard.
- **Deterministic keyframed dice tumbles.** Because the server decides the die roll authoritatively, `Dice3D.tsx` maps each value (`1..6`) to its upward face normal, computes the target quaternion, and plays a crisp ballistic toss onto the center of the board guaranteed to settle on the exact server roll.
- **First-class `prefers-reduced-motion` support.** Users with OS reduced-motion enabled get instant pawn snaps, settled dice, and a stationary camera automatically.

{{< figure src="/img/ludo/first-roll.jpg" class="wide" alt="The first turn of a game. The red base glows and a white die sits in the middle of the board after a roll. A Now Playing Archit, Your Turn badge sits at top right and the control bar shows Rolling." caption="Tossing the die directly onto the wooden board surface rather than trapping it inside a 2D HUD widget." >}}

{{< figure src="/img/ludo/turn-banner.jpg" class="wide" alt="A Bot 2's Turn banner with a green dot across the top of the board. Bot 2's green base glows. One green pawn has left its base. The move history shows Bot 2 moved token 1 from Home to number 13, then from 13 to 18. The control bar says Waiting for opponent." caption="Turn transitions tint the top banner and illuminate the active player's corner yard." >}}

One framing bug turned up that afternoon on tall aspect ratios: nudging the camera's `lookAt` target downward in world units barely shifted the board when the camera zoomed out to fit narrow screens. Switching to `PerspectiveCamera.setViewOffset` shifted the optical center by an exact pixel offset regardless of camera distance, framing mobile viewports cleanly above the stacked player cards:

{{< figure src="/img/ludo/mobile.jpg" width="390" alt="The game on a phone-sized screen. A LUDO header with Leave Room, an Archit Your Turn badge, the tilted 3D board with the red base glowing, a control bar with a die showing 3 and an End Turn button, then a two-by-two grid of player chips and an empty Move History." caption="Responsive layout on a 390-point mobile screen, with player chips and history tucked neatly beneath the 3D board." >}}

## July 12: what a cold security and rules audit uncovered

Two days after the 3D overhaul, I asked Claude Fable 5 to run a comprehensive security and correctness review across the entire repository. That single audit produced the longest commit message in `git log`, uncovering bugs that had been sitting live since December without any of my friends noticing in casual games:

- **Wide-open player impersonation and leaked password hashes.** Our reactive `getRoom` query had been serializing the room's `passwordHash` field down to every subscriber, and worse, also broadcasting every seated player's `localStorage` `playerId`! Because mutations trusted whatever `playerId` the caller passed, anyone with DevTools open could roll dice and move pawns on behalf of any opponent (or impersonate a bot). Claude introduced a secret per-seat `authToken` minted only on room creation/join and verified on every player mutation, restricted bot moves strictly to internal `botPlay` scheduler calls, and migrated room passwords to salted Web Crypto SHA-256 (while preserving backwards verification for existing `bcrypt` rooms).
- **Client/server rules drift causing 6-roll soft-locks.** For UI highlighting, the React client had been maintaining its *own* duplicate copy of valid-move logic that had quietly drifted out of sync with `convex/gameLogic.ts`. Rolling a `6` while all legal advances were blocked caused the UI to demand a pawn click that the server refused to accept, deadlocking the match. Deleting the client duplicate so React imports `convex/gameLogic.ts` directly eliminated the whole class of drift, while the same audit revived dead home-column self-blockade checks, added missing opponent-blockade checks right before the home turn-off, and fixed swapped start/turn-off constants for Green, Yellow, and Blue inside `boardPositions.ts`.
- **Graceful mid-game departures.** Previously, a human clicking *Leave Room* mid-match corrupted the turn-index modulus; now departing seats convert seamlessly into AI bots so the remaining humans can finish their game, while a daily Convex cron sweeps abandoned rooms.

Even on a weekend board-game project, running one adversarial review session in a clean context window paid for itself ten times over.

## July 27: building a zero-noise Telegram Mini App in one day

Two weeks later, on July 27, I wanted a way to launch and play Ludo directly inside my friends' Telegram group chats without forcing anyone out to a mobile browser. Claude Opus 5 drafted the architecture spec and landed all ten implementation commits before midnight.

One early boundary decision in that design doc kept the codebase remarkably clean: **Telegram rooms live in a completely separate lobby namespace from web rooms.** Both modes share the exact same Convex tables, 3D board scene, and `gameLogic.ts` engine, yet Telegram games never display 6-letter room codes and standard web `joinRoom` rejects Telegram rooms outright, keeping ugly `if (isTelegram)` branches out of the web lobby flow. We also chose Telegram's modern **Mini Apps** platform over its legacy HTML5 Games API, which opens inside a stripped-down webview lacking verified user identity and full-screen viewport controls.

### Turning a single edited chat message into the multiplayer lobby

Typing `/ludo` inside a Telegram group posts a single interactive card carrying native inline callback buttons (*Join*, *Leave*, *+ Bot*, *Start*). Because seat management runs purely through Telegram webhook callbacks, friends claim seats with one tap right in the chat stream without opening a webview first. Once the host taps *Start*, the bot edits that exact same message in place into a live scoreboard (throttled to one edit every 3 seconds), and edits it one final time to announce the winner:

{{< figure src="/img/ludo/chat.svg" class="wide" alt="Three versions of the same chat message. Waiting: Ludo, 3 of 4 players, listing Archit, Sam and Bot 3 with a robot, Tap Join to take a seat or Start to begin, and buttons Join, Leave, plus Bot, Start, Open board and Cancel. Playing: Ludo, in play, with Archit 1 of 4 home and an arrow marking his turn, Sam 0 of 4, Bot 3 2 of 4, and buttons Open board and End game; edits are throttled to one every 3 seconds. Finished: Bot 3 wins, with each player's tokens home and a New game button." >}}

Because editing an existing Telegram message triggers zero push notifications, an active four-player match creates zero notification spam for everyone else in the group chat. The *only* new message the bot ever sends is a gentle `@username` nudge when someone forgets to roll for 60 seconds, and if they still haven't moved 60 seconds after that, an AI bot automatically takes over their seat (until they reopen the Mini App to reclaim it).

Implementing two-stage idle escalation without fragile timer-cancellation bookkeeping came down to a single monotonic timestamp (`turnStartedAt`). Consolidating all four turn-advancement paths in `game.ts` behind one `commitTurnChange` helper stamps a fresh `turnStartedAt` value on every move. Each scheduled 60-second idle check carries the exact `expectedTurnStartedAt` timestamp that armed it, turning stale timers into harmless one-line no-ops:

```ts
// The turn moved on between scheduling and firing: this timer is stale.
if (input.turnStartedAt !== input.expectedTurnStartedAt) {
  return { action: "skip", reason: "turn already advanced" };
}
```

{{< figure src="/img/ludo/idle.svg" class="wide" alt="Two timelines. Plays: at 0 seconds the stamp is T, at 40 seconds the player moves and the stamp becomes T2, and at 60 seconds check(T) sees T2 and skips. Walks away: at 0 seconds the stamp is T, at 60 seconds check(T) pings with Sam, it's your turn, and arms another check 60 seconds later, and at 120 seconds check(T) hands the seat off: isBot becomes true, the token is cleared and botPlay takes the turn. Reopening the board calls claimSeat, which flips isBot back and issues a fresh token; a pending botPlay finds a human seat and returns." >}}

### How 77 passing unit tests missed a broken Telegram HMAC check

To keep web visitors from downloading Telegram's client JS, the Mini App builds from a separate lightweight Vite entry point (`telegram.html`). On launch, Telegram injects a signed `initData` query string identifying the active user. The client passes `initData` to a single Convex action (`claimSeat`), which verifies the HMAC-SHA256 signature against the bot token, enforces a 15-minute freshness window on `auth_date`, looks up the caller's Telegram user ID, and hands back the exact same per-seat `authToken` used by the web app, leaving downstream mutation auth untouched:

{{< figure src="/img/ludo/telegram-solo.jpg" width="390" alt="The Telegram Mini App's solo screen. A wooden game-box lid with THE CLASSIC RACE HOME, the gold LUDO wordmark, TABLETOP EDITION, a Who's playing picker with 1 Bot, 2 Bots and 3 Bots, each showing the pawns you'd face, a Roll Out button, and a note to add the bot to a group chat and send /ludo." caption="Solo quick-play inside the Telegram Mini App, displaying the exact opponent pawn colors the server will seat." >}}

That initial Telegram commit shipped alongside **77 green unit tests**, and failed immediately on its very first real launch inside Telegram with `"Signature verification failed"`!

{{< figure src="/img/ludo/initdata.svg" class="wide" alt="Diagram. initData from Telegram has auth_date, chat_instance, chat_type, hash, signature, start_param and user; Bot API 8.0 and later add signature. The first version dropped hash and signature, sorted and joined the rest, and its HMAC never matched hash. The fixed version drops only hash, and the HMAC matches. The key is HMAC-SHA256 of the bot token with the key WebAppData. claimSeat checks auth_date is under 15 minutes old, finds the seat by user id and returns its authToken. Below: the tests passed because no fixture had a signature field and the test helper signed with the same function it was testing." >}}

Here is what happened: starting in Telegram Bot API 8.0, modern Telegram clients append an Ed25519 `signature` parameter (used for third-party public-key verification) alongside the classic `hash` parameter. When verifying the third-party Ed25519 signature, you strip both `hash` and `signature`; when verifying the classic bot-token HMAC `hash`, however, `signature` **must remain inside the signed payload**. Claude's validator had stripped both fields! Worse, none of our 77 unit tests caught the bug for two classic reasons: none of the synthetic test fixtures included Bot API 8.0's `signature` key, and the test suite generated its expected HMACs by calling the *exact same `buildDataCheckString()` helper* it was supposed to be testing! Keeping `signature` inside the HMAC payload (and adding independent raw-string vectors plus tamper tests) fixed live sign-in immediately.

### Inline mode and four production quirks you only meet in real chats

Adding inline bot support (typing `@bot` inside *any* DM or group chat where the bot isn't even a member and tapping *"Start a game of Ludo"*) worked cleanly (trading away 60-second `@username` turn pings since Telegram gives inline bots an `inline_message_id` to edit the card, never a `chat_id` to post new messages). Actually playing live rounds in Telegram turned up five classic platform gotchas over the next three commits:

- **Missing `inline_message_id` without an initial keyboard.** Early inline lobbies hung on *"Setting up..."* forever because Telegram's servers completely omit `inline_message_id` from `chosen_inline_result` webhooks unless the initial message carries at least one inline keyboard button! (That explains why every inline game bot on Telegram renders a placeholder button on frame zero.)
- **Permanent Telegram link-preview caching.** An early mid-deploy fetch cached a half-rendered grey band for our `1280 × 720` invite card, and Telegram caches link-preview thumbnails by URL indefinitely; appending an explicit cache-busting version query fixed it:

{{< figure src="/img/ludo/invite.jpg" class="wide" alt="The invite artwork: a dark panel with THE CLASSIC RACE HOME, a large embossed gold LUDO wordmark, TABLETOP EDITION, and four glossy red, blue, green and yellow pieces." caption="The 1280×720 invite banner generated from repo scripts, served with a cache-busting version parameter for Telegram's preview crawler." >}}

- **Runaway all-bot zombie matches.** Once two-minute idle escalation converted every abandoned human seat at a table into an AI bot, the four bots happily kept rescheduling `botPlay` and editing the chat scoreboard until someone won. `botPlay` now terminates any match immediately once zero human seats remain (paired with an explicit *End Game* button).
- **Captionless inline photo pickers.** Returning inline results as `photo` items rendered a bare, untitled thumbnail grid in Telegram's picker; switching back to `article` results restored crisp titles and wide preview cards.
- **Unkillable PWA service workers inside mobile webviews.** By default, `vite-plugin-pwa` injected its service-worker registration script into *every* HTML entry point, including `telegram.html`, which would have been a disaster inside Telegram's embedded webview, where users have no hard-refresh button to evict a stale service worker. Moving SW registration explicitly into web-only `main.tsx` and adding `telegram.html` to the worker's navigation denylist kept Mini App updates instantaneous.

## What held up across eight months

Looking back across all 41 commits, the pieces that aged best were the dullest ones. Representing the entire game as pure functions over sixteen integers in `gameLogic.ts` carried us across Socket.io, Convex, Three.js, and Telegram without a single rewrite, while moving state into Convex paid off twice: turning AI bots into a two-line self-scheduling mutation in December, and reducing Telegram's two-minute idle handoff to two scheduled checks against one monotonic timestamp in July.

Just as valuable were the short design specs written before both July sprints and committed straight into `docs/` (complete with *"Changes during implementation"* and *"Unverified in local dev"* sections). Months later, sitting down to reconstruct why everything worked the way it did, those candid design notes were worth more than the commit diffs themselves.
