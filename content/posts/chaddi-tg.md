+++
title = "chaddi-tg: Seven Years of a Group Chat Bot"
date = "2026-12-01"
thumbnail = "/img/chaddi-tg/commits.svg"
images = ["/img/chaddi-tg/og.png"]
author = "Archit"
description = "A Telegram bot that has lived in my friends' group chat since 2019. A fake currency, a spaCy-powered mom joke generator, a dice game that mutes people, an AI that can read ten million old messages, and the agents that maintain it now."
tags = ["chaddi-tg", "telegram", "python", "spacy", "postgres", "ai-agents", "dev-log"]
+++

Back in March 2019, I dropped a tiny Python bot into my friends' Telegram group chat. At the time it only did two things: say hi back whenever someone greeted it, and count down the seconds until India became a global superpower. Seven years later, it is still running in that same chat, having picked up its own fiat currency, a chronic gambling habit, a "your mom" joke engine backed by a real NLP parser, and a Postgres table holding 10,254,571 messages.

The bot is named **chaddi**, short for *chaddi buddy*, Hindi slang for a childhood friend you've known since you were both wearing shorts. Inside the database schema, user records live in a `Bakchod` model (Hindi for someone who talks endless nonsense), and the in-chat currency is **₹okda**, after *rokda*, slang for cold hard cash. Those three identifiers tell you most of what you need to know about the tone of the codebase.

{{< figure src="/img/chaddi-tg/commits.svg" class="wide" alt="Bar chart of commits per month from 2019 to 2026: a burst in late 2019, a peak of 100 in April 2020, smaller bursts through 2022, nothing from mid-2023 to late 2025, then a revival in orange from October 2025" caption="The life of a group chat bot, by commit. The gap in the middle is real." >}}

## 2019: a countdown and an economy

The first real command was `/superpower`, poking affectionate fun at the early-2000s "India 2020" meme predicting India would become a developed superpower on New Year's Day 2020. Throughout 2019, running `/superpower` printed a live countdown to midnight IST on January 1, 2020. Once midnight passed, execution flipped permanently to the `else` branch, where it has stayed ever since:

```text
🇮🇳🙏 WE INVANT SUPER POWER 🙏🇮🇳
 Time Since: 6y 336d 21h 14m 9s
```

That spelling is from the original 2019 commit. Nobody has ever fixed it, and nobody is allowed to.

In October 2019, because the repository was public and carried a `CONTRIBUTING.md`, random Hacktoberfest participants on the internet started sending pull requests to my friend group's shitpost bot: a `/choose` decision helper, a cleaner `/help` menu, even patches to the mom-joke templates. Later that same month I landed a broader rewrite that moved the bot onto webhooks and introduced its two defining features: ₹okda and `/mom`.

## ₹okda: progressive taxation for shitposting

Every message you send in a group earns ₹okda, governed by a progressive curve that rewards broke chatters much faster than wealthy ones:

```python
def reward_rokda(r):
    if r is None or (r < 0):
        r = 0

    # Egalitarian policy - Poor users get more increment than richer users
    r += 100 / (r + 10) + 1
```

When your wallet is at zero, your next message earns `11` ₹okda; by the time you reach `90`, you only earn `2` per message; past a few hundred, rewards flatten out near `1.1` forever. Because the bot charges `200` ₹okda for high-impact commands, a brand-new member has to contribute roughly 96 messages to the conversation before they can afford their very first `/mom` attack. Whatever isn't spent on `/mom` quickly evaporates into `/gamble`, peer-to-peer bribes via `/daan`, or paid insults.

{{< figure src="/img/chaddi-tg/rokda.svg" class="wide" alt="Line chart: rokda earned per message falls steeply from 11 at a balance of zero to 2 at 90 and flattens near 1.1 by 1,000. A marker at 200 says one /mom costs that much, 96 messages from zero" caption="Diminishing returns, so nobody stays rich for long." >}}

## Over-engineering a "your mom" joke

`/mom` is the bot's signature move: reply `/mom` to a friend's message, and chaddi constructs a personalized "your mom" comeback out of whatever they just wrote. As juvenile as the premise is, getting it to land grammatically turned it into a surprisingly earnest little NLP pipeline.

When triggered, the handler feeds the target sentence through [spaCy](https://spacy.io/)'s English model (`en_core_web_sm`) to inspect its dependency tree and part-of-speech tags. Specifically, it hunts for a transitive verb paired with a direct object, because *"X `<verb>`-ed your mom last night"* only works when the verb actually takes an object. Picking an intransitive verb produces gibberish like *"Sam went your mom last night"*, while generic auxiliary verbs (*be*, *have*, *get*, *say*) fall flat, so an explicit stop-list filters them out.

{{< figure src="/img/chaddi-tg/mom-pipeline.svg" class="wide" alt="Diagram of /mom: the message 'I am deploying the new build tonight' is tagged by spaCy, deploying is a VERB whose object is build, so it's transitive; deploy becomes deployed; the bot replies 'Sam deployed your mom last night'" caption="A real parse from en_core_web_sm. The names are made up." >}}

When a message doesn't contain a usable transitive verb, the parser cascades down a fallback ladder: first trying adjectives (*"Sam is gloomy, your mom told me"*), then proper nouns, and finally canned one-liners. Conjugating the chosen verb into past tense uses an irregular-verb lookup table backed by a handwritten regular-inflection routine that knows to double the final consonant in *stan* → *stanned* and turn *carry* into *carried* while leaving *stay* as *stayed*. It also checks that the word actually has a verb entry before inflecting it, after early builds embarrassed themselves by inventing words like *"tableed"*.

On top of the linguistics sit a handful of pure tabletop-RPG mechanics: a 5% backfire roll flips the joke onto the person who invoked `/mom`, a 1% critical save announces that the target is *"protected by a 👁️ Nazar Raksha Kavach"* (an amulet against the evil eye), and a five-entry ring buffer per group rerolls duplicate punchlines. The function itself opens with the most honest two-line comment in the repo:

```python
# !! SEXISM !!
# make a bad joke about it
def joke_mom(sentence, protagonist, force=False):
```

## `/roll`: lockdown Russian roulette

April 2020 remains the busiest month in the repository's history at 100 commits. Everyone was stuck indoors during the first COVID lockdown, and out of that boredom came `/roll`, which turned the group chat into an hourly casino with real consequences.

When a round starts, the bot rolls a target number from 1 to 6, picks a random active member as the victim, chooses a punishment, and puts a bounty of 500 to 800 ₹okda on the table. Anyone in the chat can participate by sending Telegram's native `🎲` animated dice emoji; because Telegram generates that roll server-side, nobody can spoof it. Each person gets one roll every five minutes. Whoever hits the target number first pockets the bounty, while the unlucky victim is immediately muted, kicked, or cursed with "auto-mom" replies for the rest of the hour.

{{< figure src="/img/chaddi-tg/roll.svg" width="520" alt="Illustrated Telegram chat: chaddi posts 'Roll a 4 to mute Kabir!' with rules and a 640 rokda prize. Priya rolls a 2, then a 6 and is told she can only roll once every 5 minutes. Kabir rolls a 1. Sam rolls a 4 and wins: Kabir is muted for 59 minutes and Sam gets 640 rokda" caption="A re-enactment with made-up names. The bot's lines are its real templates." >}}

## Two more years of feature creep (2020 to 2022)

Over the next two years, `/roll` was joined by an automated daily roll scheduler, multi-message quote stitching, and whatever topical gag caught our attention that week. A few personal favorites from that era:

- **`antiwordle` (March 2022).** At the height of the daily Wordle craze, when every group chat on earth was drowning in colored square grids, we taught chaddi to inspect incoming messages for strings composed purely of `⬛🟨🟩` emoji, delete them on sight, and yell at the sender in all caps.
- **Quote of the day.** Replying `/quote` archives a message forever, and a daily cron job resurfaces one random historical gem per chat (now skipping anything already replayed within the past two weeks).
- **`/bs` and `/jyotish`.** Twin Markov-style generators that assemble enterprise consulting jargon (*synergistic*, *best-of-breed*) and dramatic Vedic horoscopes from curated word banks.
- **`/tynm`.** At 1,500 lines, the single largest command handler in the entire repository. It renders any quoted text onto a glorious saffron WhatsApp-uncle "Good Morning / Thank You" poster complete with gradients, lotus watermarks, and randomized fonts.
- **`/dalle` (November 2022).** Shipped three days after OpenAI opened public developer access to the original DALL-E API.

After June 2023, life and work got busy. For the next 27 months, the bot kept humming along on its server without a single new commit.

## 2025: handing maintenance to coding agents

In October 2025 I blew the dust off the repository with AI coding agents and landed 35 commits in a single month. Almost every change since then has started from a one-sentence prompt, most often this exact ritual:

> fetch latest issues from sentry mcp and fix all

Given that prompt, the agent queries open exceptions straight from Sentry over MCP, traces each stack trace into the handlers, writes a regression test alongside the fix, and marks the Sentry issue resolved with the commit SHA. Most weeks it cleans up mundane operational paper cuts: Telegram taking longer than five seconds to respond to `getFile`, message handlers firing on edited posts where `update.message` is `None`, or a user's forwarding rule pointing at a group chat the bot was kicked out of years ago.

Every so often, though, that Sentry sweep turns up a hilarious silent failure. In November 2026, an agent investigated an exception that had fired four times and realized `Roll.prize` was stored in a text column, throwing a `TypeError` the moment Python tried adding the prize string to a winner's numeric ₹okda balance. Because the crash happened right in the middle of the payout routine, every winning `/roll` had been dying half-finished: the database marked the round won, then aborted before paying the winner, muting the victim, posting the `WINRAR` celebration message, or scheduling the one-hour unmute timer. For weeks, `/roll` had quietly turned into a casino that refused to pay out.

In another session, I asked why our internal admin dashboard listed hundreds of groups named `"Unknown"`. Digging into Postgres showed 1,322 rows in the `group` table, 809 of which were actually one-on-one private DMs with the bot. In Telegram's Bot API, group chat IDs are negative integers while private DM chat IDs match the user's positive user ID; our ingestion hook had been blindly upserting every positive DM ID as a nameless group.

That same agent session also handled upgrading the production database from Postgres 14 to Postgres 18. Before touching the live container, it pulled a full dump down to my Mac and verified a test restore, catching an incompatibility along the way when my local Homebrew `pg_restore` turned out to be older than the server dump format. Total bot downtime during the cutover was roughly 75 seconds, and the row count matched to the single message on both sides: `10,254,571`.

## `/ai`: putting ten million old messages to work

The newest addition to chaddi is `/ai`, which routes prompts through OpenRouter with full conversational context: recent chat history, reply chains, timestamps, and any attached images or PDFs. What makes it more than a generic chatbot wrapper is the set of group-aware tools exposed to the model:

| Tool | What it does |
|---|---|
| `get_chat_history` | Pages backward through or full-text searches the chat's archived message history |
| `read_message` | Fetches a specific historical message, including attached photos or files |
| `fetch_url` | Reads and summarizes a link someone dropped in chat |
| `set_reminder` | Schedules a timed reminder ping back into the group |
| `generate_image` | Generates an image inline |
| `create_poll` | Opens a native Telegram poll |
| `remember`, `forget` | Persists long-term group notes and running lore across calls |

Giving an LLM `get_chat_history` over seven years of uninterrupted banter let the group ask questions like *"when did we first talk about booking this trip?"* or *"who promised they'd pay me back last summer?"*. After seven years of hoarding ten million messages in Postgres, it is the first feature that actually puts the archive to practical use.

## Seven years in

Today `chaddi-tg` sits at roughly 13,000 lines of Python built on `python-telegram-bot`, Peewee ORM, and Postgres, dragging along spaCy, Pillow, FFmpeg, and the OpenAI SDK to service individual gags. Around those jokes sit 876 automated tests, a Grafana metrics dashboard, Sentry error tracking, PostHog analytics, and a web admin portal, which is an absurd amount of production engineering for a bot whose flagship command insults your mother.

Honestly, I think that's the right balance. A friend-group bot doesn't need a business case or a clean product roadmap; it just needs to feel like a permanent regular in the room. Seven years on, chaddi still is, and the `/superpower` clock ticks upward every single day.

The source lives at [github.com/arkits/chaddi-tg](https://github.com/arkits/chaddi-tg), and the hosted bot is [@chaddibot](https://t.me/chaddibot) if you want to invite it into your own group. Fair warning: your friends will hate the Wordle filter.
