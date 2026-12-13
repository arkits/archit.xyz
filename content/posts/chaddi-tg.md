+++
title = "chaddi-tg: Seven Years of a Group Chat Bot"
date = "2026-12-01"
thumbnail = "/img/chaddi-tg/commits.svg"
author = "Archit"
description = "A Telegram bot that has lived in my friends' group chat since 2019. A fake currency, a spaCy-powered mom joke generator, a dice game that mutes people, an AI that can read ten million old messages, and the agents that maintain it now."
tags = ["chaddi-tg", "telegram", "python", "spacy", "postgres", "ai-agents", "dev-log"]
+++

In March 2019 I added a bot to my friends' Telegram group. It said hi back if you said hi, and it counted down to India becoming a superpower. It's still there. Since then it has collected a fake currency, a gambling problem, a mom joke generator built on a real NLP library, and a Postgres table with 10,254,571 messages in it.

The bot is called chaddi, as in "chaddi buddy", Hindi slang for a friend you've known since you were in shorts. In the database, users are `Bakchod` rows, from the Hindi for someone who talks nonsense. The currency is ₹okda, from *rokda*, slang for cash. That tells you most of what you need to know about the codebase.

{{< figure src="/img/chaddi-tg/commits.svg" class="wide" alt="Bar chart of commits per month from 2019 to 2026: a burst in late 2019, a peak of 100 in April 2020, smaller bursts through 2022, nothing from mid-2023 to late 2025, then a revival in orange from October 2025" caption="The life of a group chat bot, by commit. The gap in the middle is real." >}}

## 2019: a countdown and a currency

The first real feature was `/superpower`. In the early 2000s, India 2020 was a popular vision of the country as a developed superpower by that year. So the bot counted down to midnight IST on January 1, 2020. After that, the code took the other branch:

```text
🇮🇳🙏 WE INVANT SUPER POWER 🙏🇮🇳
 Time Since: 6y 336d 21h 14m 9s
```

The spelling is original. Nobody has fixed it, and nobody will.

October 2019 was Hacktoberfest. The repo was public and had a CONTRIBUTING.md, and strangers sent pull requests: a `/choose` command, a help handler, a tweak to the mom jokes. The same month got the "significant re-write" that added ₹okda and `/mom`, and moved the bot to webhooks.

## ₹okda

Every message you send earns ₹okda. How much depends on how much you already have:

```python
def reward_rokda(r):
    if r is None or (r < 0):
        r = 0

    # Egalitarian policy - Poor users get more increment than richer users
    r += 100 / (r + 10) + 1
```

At zero you get 11 per message. At 90 you get 2. Past a few hundred it's about 1, forever. The bot charges 200 for the good commands, so a new member has to post about 96 messages before they can afford their first `/mom`. The rest goes on `/gamble`, on `/daan` to pay each other off, and on insults.

{{< figure src="/img/chaddi-tg/rokda.svg" class="wide" alt="Line chart: rokda earned per message falls steeply from 11 at a balance of zero to 2 at 90 and flattens near 1.1 by 1,000. A marker at 200 says one /mom costs that much, 96 messages from zero" caption="Diminishing returns, so nobody stays rich for long." >}}

## The mom joke generator

`/mom` is the bot's oldest bit. You reply `/mom` to someone's message, and the bot builds a "your mom" joke out of what they said. It's dumb. It's also a decent little NLP pipeline.

The handler runs the message through spaCy's small English model, `en_core_web_sm`, and looks at the part-of-speech tags. It wants a verb, preferably one with a direct object, because "X *verb*-ed your mom last night" only reads right with a transitive verb. Intransitive verbs give you "Sam went your mom last night", which isn't a joke. Neither are boring verbs like *be*, *have*, *get* or *say*, so there's a list of those to skip.

{{< figure src="/img/chaddi-tg/mom-pipeline.svg" class="wide" alt="Diagram of /mom: the message 'I am deploying the new build tonight' is tagged by spaCy, deploying is a VERB whose object is build, so it's transitive; deploy becomes deployed; the bot replies 'Sam deployed your mom last night'" caption="A real parse from en_core_web_sm. The names are made up." >}}

If there's no usable verb, it falls back to an adjective ("Sam is gloomy, your mom told me"), then a proper noun, then a canned reply. The past tense comes from a lookup table of irregular verbs, with a hand-written fallback for regular ones. That fallback knows to double the consonant in *stan* → *stanned* and that *carry* becomes *carried* but *stay* becomes *stayed*. It refuses to past-tense a noun with no verb form, because the bot used to invent words like "tableed".

A few rules exist only for comedy. One time in twenty the joke flips and lands on the person who asked for it. One time in a hundred the target is "protected by a 👁️ Nazar Raksha Kavach", a charm against the evil eye. The bot remembers its last five punchlines per chat and rerolls repeats. And the function that builds the joke opens with an honest comment:

```python
# !! SEXISM !!
# make a bad joke about it
def joke_mom(sentence, protagonist, force=False):
```

## /roll

`/roll` came out of the April 2020 lockdown and turned the chat into a casino. The bot picks a number from 1 to 6, a random victim, a punishment and a prize between 500 and 800 ₹okda. Then anyone can post Telegram's 🎲 dice emoji, which Telegram rolls server-side, so nobody can cheat. One roll per person every five minutes. The first person to hit the number wins the prize, and the victim gets muted, kicked or put on "auto-mom" for the rest of the hour.

{{< figure src="/img/chaddi-tg/roll.svg" width="520" alt="Illustrated Telegram chat: chaddi posts 'Roll a 4 to mute Kabir!' with rules and a 640 rokda prize. Priya rolls a 2, then a 6 and is told she can only roll once every 5 minutes. Kabir rolls a 1. Sam rolls a 4 and wins: Kabir is muted for 59 minutes and Sam gets 640 rokda" caption="A re-enactment with made-up names. The bot's lines are its real templates." >}}

## 2020 to 2022

April 2020 is still the busiest month the repo has had, with 100 commits. It was the first COVID lockdown, and that month built `/roll`, the daily roll job, and quotes that can stitch several forwarded messages together.

The command list kept growing for two years after that. A few I'm fond of:

- **antiwordle.** In March 2022, when Wordle grids were everywhere, the bot started deleting any message that looked like a Wordle grid and replying with something rude in capitals. It detects a grid by checking that it's only made of ⬛🟨🟩 squares.
- **Quote of the day.** `/quote` saves a message. Every day the bot posts a random saved quote from that group, now with a check that skips any quote it already posted in the last two weeks.
- **`/bs`** generates corporate nonsense from lists of words like *synergistic* and *best-of-breed*. **`/jyotish`** generates horoscopes the same way.
- **`/tynm`** is the biggest handler in the repo at 1,500 lines. It turns any message into a saffron "thank you" poster in the style of a WhatsApp good-morning forward, with a gradient, a lotus watermark and random fonts.
- **`/dalle`** arrived in November 2022, three days after OpenAI opened the DALL-E API to developers.

Then I got busy. The last commit for a long time was in June 2023, and the code sat untouched for 27 months.

## 2025: the agents show up

In October 2025 I came back with coding agents and got 35 commits in a month. Since then most changes have come from prompts that are a sentence long. My most common one is:

> fetch latest issues from sentry mcp and fix all

The agent pulls the open issues from Sentry, finds the cause of each, fixes it with a test, and resolves the issue with the commit that fixed it. Most are dull. Telegram took longer than five seconds to answer `getFile`. A handler ran on edited messages, which have no `update.message`. A user's forwarding rule pointed at a group the bot had been kicked from.

Sometimes it finds a real bug. In November 2026 one Sentry issue had fired four times: `Roll.prize` was stored as text, and adding it to the winner's balance crashed. Every winning roll had been failing halfway through. The winner was recorded, but never paid. The victim was never muted. Nobody got the WINRAR message, and the one-hour reset never got scheduled. For a while, `/roll` was a game nobody could collect on.

Another time I asked why the admin dashboard listed so many groups as "Unknown". There were 1,322 chats in the `group` table, and 809 of them were private DMs with the bot. Group IDs in Telegram are negative, and a DM's ID is the user's own ID, so the bot had been saving every DM as a group with no title.

The same session upgraded Postgres from 14 to 18. It took a verified backup to my Mac first. The first backup failed verification, because Homebrew's `pg_restore` was older than the server. The bot was down for about 75 seconds, and the message count matched before and after: 10,254,571.

## /ai

The newest part of the bot is `/ai`. It sends the conversation to a model through OpenRouter, along with recent messages from the chat, who replied to whom, timestamps, and any attached photos or PDFs. It also gets tools:

| Tool | What it does |
|---|---|
| `get_chat_history` | pages back through the stored messages for this chat, or searches them |
| `read_message` | opens one message, including its photo or file |
| `fetch_url` | reads a link someone posted |
| `set_reminder` | schedules a reminder in the chat |
| `generate_image` | makes an image |
| `create_poll` | starts a Telegram poll |
| `remember`, `forget` | keeps notes about the group between calls |

With `get_chat_history` and seven years of messages, the bot can answer questions like "when did we first talk about this trip" or "who said they'd pay me back". It's the first feature that does something useful with the message table.

## What it is

chaddi-tg is about 13,000 lines of Python on python-telegram-bot, Peewee and Postgres, with spaCy, Pillow, FFmpeg and the OpenAI SDK pulled in by individual jokes. It has 876 tests, a Grafana dashboard, Sentry and PostHog, and a web admin UI. That's a lot of process for a bot whose signature command insults your mother.

I think that's fine. A group chat bot doesn't need to be useful. It needs to be part of the chat, and seven years in, chaddi is. The `/superpower` counter still goes up every day.

The code is at [github.com/arkits/chaddi-tg](https://github.com/arkits/chaddi-tg), and the bot is [@chaddibot](https://t.me/chaddibot) if you want to add it to your own group. Your friends will hate the Wordle thing.
