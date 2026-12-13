+++
title = "Ludo, Three Times Over"
date = "2026-07-27"
thumbnail = "/img/ludo/valid-moves.jpg"
author = "Archit"
description = "A multiplayer Ludo game built in three sittings over eight months. A Socket.io server that lasted three days, a move to Convex, a WebGL board, a code review that found the security holes, and a Telegram version written in a day."
tags = ["ludo", "game", "multiplayer", "convex", "threejs", "telegram", "ai-agents"]
+++

[Ludo](https://ludo.archit.xyz) is the race game with four colours, a die and four tokens each to get home. This version runs in a browser tab. You make a room, send the link, fill empty seats with bots and play. No install and no account.

The repository ([arkits/ludo](https://github.com/arkits/ludo)) has 41 commits. They came in three sittings. One week in December 2025, two days in July 2026, and then one long day at the end of July. Each sitting rebuilt something big: the backend, then the board, then the place you play from. The rules file came through all of it.

{{< figure src="/img/ludo/valid-moves.jpg" class="wide" alt="The current Ludo game in a browser. A wooden table with a tilted 3D Ludo board. The red base in the top-left glows red, and its four pawns are lit up because the player has rolled a 6. Green, blue and yellow pawns are spread around the track. On the left, player cards for Archit and three bots and a move history. At the bottom, a die showing 6 and the text Move your token." caption="The game today, mid-game against three bots. I rolled a 6, so my four pawns in the glowing base are the legal moves." >}}

{{< figure src="/img/ludo/timeline.svg" class="wide" alt="Bar chart of commits per day. December 6 to 12, 2025: 3, 3, 0, 3, 9, 6, 1, annotated Socket.io server on the 6th, Convex on the 9th, and bots, history and PWA on the 10th. A seven-month gap. July 10 and 12, 2026: 5 and 1, annotated WebGL board and review. A two-week gap. July 27: 10, annotated Telegram." >}}

## Day one: a server that kept everything in memory

The first commit, on December 6, was 13,700 lines across a `client/` and a `server/` folder, about 9,000 of them lockfiles. The client was React and Vite. The server was Express with Socket.io, and every room lived in a `Map` inside the Node process:

```ts
export interface Player {
  id: string; // socket.id
  nickname: string;
  color: PlayerColor;
  tokens: Token[];
  isReady: boolean;
}
```

The browser sent `roll-dice`, `move-token` and `end-turn` events, the server ran them through `ludoEngine.ts`, and it broadcast the new state to the room. It worked on day one, which is the good thing about Socket.io.

{{< figure src="/img/ludo/day1.jpg" class="wide" alt="The first version of the game. A cream header reading LUDO ONLINE with Room K7QX2M, Copy Link and Leave Room buttons. On the left, white player cards for Archit and Bots 1 to 3. On the right, a flat SVG Ludo board with pastel bases, white circles holding the tokens, a few tokens on the track, and a die showing 4 below it." caption="December 6. The old backend is long gone, so I rendered this from that commit's components with a staged game. Look at the bases: the coloured slot circles and the tokens are drawn separately and don't line up." >}}

The identity line is the weak spot. A player *was* their socket. Lose wifi for a second and you came back as a stranger, and your seat was still in the room with nobody in it. Restart the server and every game was gone. Bots would have needed their own timers in that process, and I'd have had a second thing to deploy.

## Three days later: Convex

On December 9 the `server/` folder was deleted. In its place was `convex/`, with a schema, a rules file and mutations, plus a 676-line Cursor rules file about how to write Convex code.

[Convex](https://convex.dev) is a database where you write the backend as TypeScript functions. A query like `getRoom` is reactive: every browser that subscribes gets the new result whenever the data it read changes. A mutation like `rollDiceMutation` runs as a transaction. That's the whole multiplayer layer. Nobody broadcasts anything. A mutation writes the `rooms` and `players` tables, and Convex pushes the new room to everyone watching it.

{{< figure src="/img/ludo/backend.svg" class="wide" alt="Two architectures side by side. Left, December 6: three browsers send roll-dice, move-token and end-turn events to a Node process holding a Map of rooms keyed by socket id, which emits state back. Downsides: a restart loses every game, a reconnect is a new player, bots need their own timers, a second process to deploy. Right, December 9: browsers call mutations (rollDice, moveToken, endTurn) which write the rooms and players tables, and a getRoom query re-runs on every write and pushes to every browser. A scheduler box loops back into the mutations as botPlay. Upsides: the room lives in a database, each mutation is a transaction, clients never broadcast, bots are a delayed mutation." >}}

Player identity became a random id in `localStorage`, so a reload kept your seat. That fixed the reconnect problem. It also opened a hole I didn't see until July, because anyone who knew your id could act as you.

### The rules are 16 integers

The rules engine is `convex/gameLogic.ts`, and it's pure functions over plain objects. Each player has four tokens, and each token is one number:

```ts
position: number; // -1 = in home base, 0-51 = on main track,
                  // 52-57 = in home column (52-56 = squares, 57 = finished)
```

The 52 squares of the loop are shared, so square 20 means the same square for everyone. Each colour enters the loop at its own start square and turns off into its own home column one square before it would get back to its start. Squares 52 to 57 are reused by every colour, because a red token at 54 and a blue token at 54 are in different columns and can never meet.

{{< figure src="/img/ludo/track.svg" class="wide" alt="A 15 by 15 Ludo board with every track square numbered 0 to 51 clockwise. Red's start square 0 is on the left arm, green's 13 on the top arm, yellow's 26 on the right arm and blue's 39 on the bottom arm. Safe squares 0, 8, 13, 21, 26, 34, 39 and 47 are outlined. Red's home column is numbered 52 to 56 along the left arm, with 57 at the centre. A legend explains -1 for the base, 0 to 51 for the loop, 52 to 56 for the home column and 57 for finished, and lists each colour's start square and the square after which it turns home: red 0 and 51, green 13 and 12, yellow 26 and 25, blue 39 and 38." >}}

`calculateNewPosition` measures how far a token has come from its own start, adds the roll, and checks whether that takes it past its turn-off. If it does, the token goes into its column, and it has to land on 57 exactly. Overshooting the finish isn't a legal move.

The rest is a handful of checks in `getValidMoves`. You need a 6 to leave the base. Two tokens of one colour on a square make a block, and nobody else can land on it or pass it. You can't jump your own tokens in the home column. Landing on a lone opponent sends it back to its base, except on the eight safe squares. Three sixes in a row forfeit the turn.

I like this file. Every version of the game after December ran on it. The 3D board, the code review and the Telegram bot all changed what's around it, not what's in it.

### Bots are a mutation that schedules itself

The next day, bots. In the Socket.io version a bot would have needed a timer in the server process. In Convex a bot is an internal mutation, `botPlay`, that the scheduler runs after a delay. When the turn passes to a bot seat, the mutation that passed it schedules `botPlay` 1.5 seconds out. `botPlay` rolls and schedules itself again two seconds later. The second run picks a move, plays it, and hands the turn on, which may schedule the next bot.

{{< figure src="/img/ludo/botturn.svg" class="wide" alt="A time axis. At 0 seconds a human moves: moveTokenMutation calls commitTurnChange and the next seat is a bot. runAfter 1500 leads to botPlay number 1 at 1.5 seconds, which sees hasRolledDice false, calls applyRollToRoom and schedules itself with runAfter 2000. At 3.5 seconds botPlay number 2 calls chooseBotMove, applies the move and commits the turn change, leading to the next bot. A side panel lists the bot's scores: finish a token plus 200, capture plus 100, leave the base plus 50, in home column 30 plus 5 per square, land on a safe square plus 10, progress on the loop half a point per square. Highest score wins, no lookahead, no fear of being captured." >}}

`chooseBotMove` is greedy. It scores each legal move and plays the best one: finishing a token beats a capture, a capture beats leaving the base, and after that it prefers whichever token is furthest along. It doesn't look ahead, and it doesn't worry about landing just in front of an opponent. It's simple, and it's enough to fill a table when you don't have four people.

The delays are for people. The first bots moved instantly, and a table of three bots finished its turns before you could see what happened.

### The rest of December

The other December commits were polish. A move history panel. Spacebar to roll. Responsive tokens sized in percentages. A PWA manifest and icons. On the 11th, a CSS die that tumbled in 3D, and a pull request from Vercel's bot adding their analytics. Then I stopped.

{{< figure src="/img/ludo/dec-lobby.jpg" class="wide" alt="The December lobby. A torn-paper card on a brown background with a LUDO wordmark, the subtitle CLASSIC BOARD GAME, a description of the game, three emoji features for Roll and Move, 2-4 Players and Play Online, and two brown buttons: Create Room and Join Room." caption="The lobby as it stood on December 11." >}}

{{< figure src="/img/ludo/dec-game.jpg" class="wide" alt="The December game screen. A torn-paper header with the LUDO logo, a paper sidebar of player cards with BOT badges and a Move History list, and a flat SVG board with pastel bases, glossy tokens and a pink control strip at the bottom showing a die with 4 and the text Move your token." caption="The December board, staged the same way as the day-one shot. Same SVG grid, more paper texture." >}}

## Seven months later: a board you can look at

I came back on July 10 with Claude and a different goal. The game worked. It just looked like a web form with a board in it.

The first commit of the day deleted 1,280 lines, most of them CSS. The second was a design spec, 92 lines, written with Claude Fable 5 and approved before any code changed. It set the scope: replace the flat SVG board with a full-screen WebGL scene, keep the vintage board-game look, animate the tokens, the die and the turn handoff, and leave the rules and the Convex schema alone. It also made calls I'd have dithered on. No physics engine for the die. No SVG fallback if WebGL fails. Reuse the existing 600×600 pixel grid from `boardPositions.ts` for the 3D coordinates, so there's no second copy of the layout math.

Then came a 1,566-line implementation plan, and Claude Sonnet 5 built it in one commit using react-three-fiber.

{{< figure src="/img/ludo/lobby.jpg" class="wide" alt="The current lobby. A dark wooden panel with brass screws. On the left, THE CLASSIC RACE HOME above a large gold LUDO wordmark, TABLETOP EDITION, four glossy red, blue, green and yellow pieces and a short description. On the right, Choose your seat, with Create Room and Join Room buttons." caption="The lobby now. It's a game box lid." >}}

{{< figure src="/img/ludo/lounge.jpg" class="wide" alt="The waiting room, called Player Lounge. An invite code WT3EF5 in large gold letters with a Copy Invite Link button, a Your piece panel with the name Archit and four colour choices, a Players grid with Archit marked You and Host and Bots 1, 2 and 3, and a Start Game button across the bottom." caption="The waiting room, after I added three bots. The host can add and remove them." >}}

Some of what's in that commit:

**Pawns are turned on a lathe.** `Pawn.tsx` builds the pawn from nine points of a profile, base, waist, collar, neck and head, spun round with `THREE.LatheGeometry`. No model file.

**Moves are walked, not slid.** `tokenPath.ts` takes the old and new position and lists every square in between, including the turn into the home column. The pawn hops each one in 0.24 seconds on a sine arc. A captured pawn doesn't hop back around the board. It flies straight to its base.

**The die lands on the right number.** The server decides the roll. `Dice3D.tsx` keeps a table of which face normal carries which number, builds the quaternion that turns that face up, and tumbles the die toward it. It's a keyframed toss, not a simulation, so it can't land on the wrong face.

**It respects reduced motion.** With `prefers-reduced-motion` on, pawns snap to their squares, the camera stops drifting and the die appears already settled.

{{< figure src="/img/ludo/first-roll.jpg" class="wide" alt="The first turn of a game. The red base glows and a white die sits in the middle of the board after a roll. A Now Playing Archit, Your Turn badge sits at top right and the control bar shows Rolling." caption="The first roll of a game. The die is tossed onto the board itself, not into a UI box." >}}

{{< figure src="/img/ludo/turn-banner.jpg" class="wide" alt="A Bot 2's Turn banner with a green dot across the top of the board. Bot 2's green base glows. One green pawn has left its base. The move history shows Bot 2 moved token 1 from Home to number 13, then from 13 to 18. The control bar says Waiting for opponent." caption="Turn handoff. The banner takes the colour of whoever is up, and their base glows." >}}

There was one fix the same day. The board sat too high on tall screens, because the camera was nudging its look-at point by a fixed distance, and that barely moves anything when the camera is far away. The fix was `PerspectiveCamera.setViewOffset`, which shifts the rendered frame by an exact number of pixels whatever the window size. The base glow came later, on July 27. Before that, the board itself didn't show whose turn it was.

{{< figure src="/img/ludo/mobile.jpg" width="390" alt="The game on a phone-sized screen. A LUDO header with Leave Room, an Archit Your Turn badge, the tilted 3D board with the red base glowing, a control bar with a die showing 3 and an End Turn button, then a two-by-two grid of player chips and an empty Move History." caption="On a 390-point-wide screen the sidebar moves under the board." >}}

## July 12: the review

Two days later I asked Claude Fable 5 to review the whole codebase. The commit that came out of it is the longest message in the repository, and I'd been playing this game for seven months without noticing most of it.

The worst was security. `getRoom` sent `passwordHash` to every client. Player ids came from `localStorage` and every mutation trusted them, and every player's id was right there in the room data, so anyone in a room could roll and move for anyone else. Nothing stopped a browser from calling the mutations as a bot, either. The fix was a per-seat `authToken`, issued when you create or join a room and checked by every player-facing mutation. Bots run only through the internal `botPlay`. The password hashing moved from bcrypt inside a mutation to salted SHA-256 with Web Crypto, and old bcrypt hashes still verify.

Then the rules. The client had its own copy of the move logic for highlighting legal pawns, and it had drifted from the server's. One drift caused a soft-lock: roll a 6 when your only moves are blocked, and the client waited for a move the server wouldn't accept. The fix deleted the client's copy, so it now calls the same `convex/gameLogic.ts` the server runs. The check for jumping your own tokens on the way into the home column was dead code, and nothing checked for opponent blocks on the squares just before it. And `boardPositions.ts` had green, yellow and blue's start and turn-off constants swapped, which broke the home-column animation.

Leaving mid-game used to corrupt the turn order. Now your seat turns into a bot. A daily cron deletes stale rooms. Seventeen new rules tests brought the suite to 31.

Every one of these was in the December code, and none of them showed up in casual play with friends. That's the case for asking for a review even on a toy.

## July 27: Telegram in a day

On July 27 I added a way to play from inside a Telegram group, without leaving the chat. Claude Opus 5 wrote the design doc and the code, and there were ten commits by midnight.

The design doc made one decision that everything else follows: **Telegram play is a separate world.** It shares the tables and the rules engine but not the lobbies. A Telegram match never shows a room code, and `joinRoom` refuses it outright. That kept every `if (isTelegram)` out of the existing room code. The doc also explains why it uses Telegram's Mini Apps and not its older Games platform. Games pages open in a plain in-app browser with no identity and no viewport API, and a full-screen 3D board needs both.

### The chat is the lobby

`/ludo` in a group posts one message with buttons. Join, Leave, + Bot and Start are callback buttons, handled entirely by the webhook, so nobody has to open anything to sit down. When the game starts, the bot edits that same message into a status board. It edits it again when someone wins.

{{< figure src="/img/ludo/chat.svg" class="wide" alt="Three versions of the same chat message. Waiting: Ludo, 3 of 4 players, listing Archit, Sam and Bot 3 with a robot, Tap Join to take a seat or Start to begin, and buttons Join, Leave, plus Bot, Start, Open board and Cancel. Playing: Ludo, in play, with Archit 1 of 4 home and an arrow marking his turn, Sam 0 of 4, Bot 3 2 of 4, and buttons Open board and End game; edits are throttled to one every 3 seconds. Finished: Bot 3 wins, with each player's tokens home and a New game button." >}}

Edits don't send notifications, so a game in progress makes no noise in the group. The only new message the bot ever sends is a ping, when someone has sat on their turn for a minute. A minute after that, a bot takes their seat. Reopening the board takes it back.

That escalation could have needed a pile of timer bookkeeping. It doesn't, because of one field. `game.ts` used to advance the turn in four places, each patching the same four fields by hand. They all go through one function, `commitTurnChange`, which stamps `turnStartedAt` with a new value every time. Each idle check is scheduled with the stamp it was armed with, and does nothing if the room's stamp has moved:

```ts
// The turn moved on between scheduling and firing: this timer is stale.
if (input.turnStartedAt !== input.expectedTurnStartedAt) {
  return { action: "skip", reason: "turn already advanced" };
}
```

{{< figure src="/img/ludo/idle.svg" class="wide" alt="Two timelines. Plays: at 0 seconds the stamp is T, at 40 seconds the player moves and the stamp becomes T2, and at 60 seconds check(T) sees T2 and skips. Walks away: at 0 seconds the stamp is T, at 60 seconds check(T) pings with Sam, it's your turn, and arms another check 60 seconds later, and at 120 seconds check(T) hands the seat off: isBot becomes true, the token is cleared and botPlay takes the turn. Reopening the board calls claimSeat, which flips isBot back and issues a fresh token; a pending botPlay finds a human seat and returns." >}}

Nothing ever gets cancelled. A stale timer fires, sees a different stamp, and returns.

### Proving who you are

The board itself is the same 3D scene, served from a second Vite entry, `telegram.html`, so web visitors never download Telegram's SDK. When it opens, Telegram hands the page `initData`, a query string of fields that includes the user and is signed with an HMAC keyed off the bot token. The Mini App sends it to one action, `claimSeat`, which checks the signature, checks it's under 15 minutes old, finds the seat by Telegram user id and returns that seat's `authToken`. From then on the page uses the same mutations as the website. `isAuthorized` didn't change at all.

{{< figure src="/img/ludo/telegram-solo.jpg" width="390" alt="The Telegram Mini App's solo screen. A wooden game-box lid with THE CLASSIC RACE HOME, the gold LUDO wordmark, TABLETOP EDITION, a Who's playing picker with 1 Bot, 2 Bots and 3 Bots, each showing the pawns you'd face, a Roll Out button, and a note to add the bot to a group chat and send /ludo." caption="Solo mode, from the bot's menu button. I rendered this locally from the repository with fake launch data. The picker shows the pawns you'll face, in the seat order the server will use." >}}

The first commit had 77 new tests, and every real launch still failed with "Signature verification failed".

{{< figure src="/img/ludo/initdata.svg" class="wide" alt="Diagram. initData from Telegram has auth_date, chat_instance, chat_type, hash, signature, start_param and user; Bot API 8.0 and later add signature. The first version dropped hash and signature, sorted and joined the rest, and its HMAC never matched hash. The fixed version drops only hash, and the HMAC matches. The key is HMAC-SHA256 of the bot token with the key WebAppData. claimSeat checks auth_date is under 15 minutes old, finds the seat by user id and returns its authToken. Below: the tests passed because no fixture had a signature field and the test helper signed with the same function it was testing." >}}

Newer Telegram clients add a `signature` field, which is for a different check that third parties use. The code dropped it from the string it hashed, as that other check does. For the bot-token HMAC, only `hash` is left out. The tests couldn't catch it, because none of the fixtures had a `signature` field, and the test helper signed its payloads with the same `buildDataCheckString` it was testing. The fix kept `signature` in, and added a test on the exact string plus a tamper test that changes `signature`.

### Inline mode, and what live use found

Then inline mode: type `@bot` in any chat and pick "Start a game of Ludo". That posts the lobby as a message from you, so the bot doesn't have to be in the group. The catch is that the bot gets an `inline_message_id` it can edit but no chat id, so it can never post into that chat. Inline games get the status board and the bot handoff, and no pings.

The next three commits fixed four things that only showed up in a real chat:

- Inline games sat on "Setting up…" forever. Telegram only sends `inline_message_id` back if the posted message has an inline keyboard. That's why every inline bot shows a button from the first frame. It isn't a style.
- The invite image showed a grey band. The file was fine. Telegram had cached a bad copy, probably fetched mid-deploy, and it caches link-preview images by URL forever. The URL now carries a version number.
- Games played themselves forever. Once idle escalation had handed every seat to a bot, the bots kept rescheduling each other and rewriting the status board. `botPlay` now ends any game with no humans left, and there's an End game button.
- Photo results show as a thumbnail grid with no title, so the picker showed a bare image. They went back to an article result with a big link preview.

{{< figure src="/img/ludo/invite.jpg" class="wide" alt="The invite artwork: a dark panel with THE CLASSIC RACE HOME, a large embossed gold LUDO wordmark, TABLETOP EDITION, and four glossy red, blue, green and yellow pieces." caption="The invite image, generated by a script in the repo, now at 1280×720 with a cache-busting version in its URL." >}}

One small one I liked: `vite-plugin-pwa` injects its service-worker registration into every HTML entry, so the Mini App would have got a service worker. Inside Telegram's webview you can't hard-refresh, so a stale worker would be stuck there. Registration moved into `main.tsx`, and `telegram.html` is on the worker's deny list.

## What lasted

Looking back at the 41 commits, what lasted was the boring part. `gameLogic.ts` is pure functions over sixteen integers, and it ran under a Socket.io server for three days, then Convex, then a WebGL board, then a Telegram bot, with fixes but never a rewrite. The Convex move paid off twice. Once for bots, which became a mutation on a timer, and again for Telegram, where the whole idle handoff is two scheduled checks and a timestamp.

The other thing I'd do again is the specs. Both July sittings started from a short design document, and both are still in `docs/`. The Telegram one has a "Changes during implementation" section and a list of what wasn't verified. When I came back to write this, those were the first things I read.
