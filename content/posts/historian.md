+++
title = "Historian: Six Years, Three Rewrites, One Table"
date = "2026-02-18"
thumbnail = "/img/historian/dashboard.jpg"
author = "Archit"
description = "Historian collects what I read, like and listen to into one searchable timeline. It started in the 2020 lockdown, got rebuilt in 2022, and was thrown out and rewritten in 2026. The table it writes to has barely changed."
tags = ["historian", "typescript", "bun", "postgres", "full-text-search", "browser-extension", "dev-log"]
+++

In April 2020 I was stuck indoors and saving things everywhere. Reddit posts, Instagram posts, songs on Last.fm, articles in an RSS reader. Each service had its own "saved" list, and none of them could answer "what was that thing I saw in March". So I started Historian, a personal archive that copies all of it into one timeline in my own database. The README's tagline was *#NeverForget*.

It has been rewritten twice since then. The latest version started by deleting 65,469 lines. The idea and the core table survived every time.

{{< figure src="/img/historian/dashboard.jpg" class="wide" alt="Historian's 2026 dashboard in a dark theme with a blackletter heading reading Namaste, Demo: counters for total items, content types, this week and today, an activity heatmap, and a recent activity list of pages, songs and videos" caption="The current dashboard, running locally on made-up data. My real history stays out of blog posts." >}}

## 2020: agents

The first version was an Express server with TypeORM and Postgres, a React frontend in Material UI yellow, and a folder called `agents`. Each agent was a small script that logged into one service and copied things out: an Instagram saved-posts saver, a Reddit agent for saved posts, a Last.fm agent for now-playing, and a tool to dump an RSS feed. In September a Chrome extension joined them and started sending every page I visited.

{{< figure src="/img/historian/2020-timeline.jpg" class="wide" alt="Historian in 2020: a yellow app bar reading Archit, 4322 saved, a search box, a Randomize button, and a list of Last.fm now-playing cards with album art" caption="Mid-2020. 4,322 things saved, and a Randomize button for when I wanted to be surprised by my own past." >}}

This was the entity everything went into:

```typescript
@Entity()
export class History {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column('timestamp')
    timestamp: Date;

    @Column()
    type: string;

    @ManyToOne((type) => User)
    savedBy: User;

    @Column('jsonb')
    metadata: object;
}
```

A type, a time, an owner, and a blob of JSON. A Reddit post and a song have nothing in common except that they happened at some point and belonged to me. So the row stores just that, and each type puts whatever it needs in the JSON.

## 2022: OAuth and a dashboard

In mid-2022 I rebuilt it as a monorepo: Express and Prisma on the backend, Next.js on the front, and real OAuth flows for Reddit, Spotify and YouTube instead of scraping. It got a blackletter logo, a dashboard with a chart of activity per source, and an agents page with a "Test connection" button for each service.

{{< figure src="/img/historian/2022-dashboard.jpg" class="wide" alt="Historian in 2022: a teal dashboard with an orange header, a line chart of timeline activity by source, system stats showing 2,296 total saved, and columns of recently saved Reddit posts, Spotify plays and YouTube likes" caption="June 2022. The Spotify line is the busy one." >}}

{{< figure src="/img/historian/2022-agents.jpg" alt="The 2022 agents page with cards for Reddit, Spotify and YouTube, each with its last refresh time, total saved, and Connect and Test Connection buttons" caption="Each source was an \"agent\" with its own refresh schedule." >}}

Then I stopped working on it. A few commits in late 2022, and nothing for three years.

## 2026: delete it all

In November 2025 I came back and spent 30 commits patching the 2022 code: the Reddit OAuth client, cookie settings, the deploy script. On January 4, 2026 I gave up on that and made a commit called "get em outta here". It deleted 150 files and 65,469 lines. The next day the repo was a Bun template again, and by that night it had about 40 commits of a new app.

The new stack is Bun, React 19, tRPC, Drizzle and better-auth. Much of it was written by coding agents working from an AGENTS.md, which is how a side project that has sat for three years gets restarted in a day. Here is the table now, trimmed a little:

```typescript
export const history = pgTable("history", {
  id: uuid("id").primaryKey().defaultRandom(),
  timelineTime: timestamp("timelineTime", { withTimezone: true }).notNull(),
  type: text("type").notNull(),
  contentId: text("contentId").notNull(),
  content: jsonb("content").notNull(),
  searchContent: text("searchContent"),
  searchVector: tsvector("searchVector").generatedAlwaysAs(/* see below */),
  userId: text("userId").notNull().references(() => user.id),
});
```

It's the 2020 entity with two additions. `contentId` identifies an item within its source, so a sync that sees the same song twice can skip it. And `searchVector` makes the table searchable, which the first two versions never really were.

{{< figure src="/img/historian/architecture.svg" class="wide" alt="Diagram: a Chrome and Firefox extension, Spotify OAuth and YouTube OAuth all send items to a Bun server, which writes them into one Postgres history table with a jsonb content column, a generated tsvector with a GIN index, and a unique index; the React app reads it back" caption="Three sources, one table." >}}

## The extension

The browser extension does most of the collecting now, on Chrome and Firefox. A content script records each page you land on: URL, title, referrer, meta tags, the first 1,000 characters of the main content, and how long you stayed. It skips browser-internal pages like `chrome://` and `about:`. The background worker queues visits and posts them in batches of 50 every 30 seconds to `/api/extension/import`, signed with an API key you create in Settings.

Raw page visits are noisy. You reload a page, click through three pages of the same docs site, come back to a tab. The timeline has a **Combine** toggle that folds visits together when they're on the same domain within five minutes, or when their titles are more than 80% the same. A docs page you opened 50 times becomes one card that says "50 visits".

{{< figure src="/img/historian/timeline.jpg" class="wide" alt="The history timeline: a date marker for Wednesday, December 9, then cards down a vertical line for a Spotify play, a Hacker News page and a YouTube like, each with a type badge, a visit count and a time" caption="The timeline mixes every source in time order. Type badges say where each item came from." >}}

## Search

Search was the point all along, and it's the newest part. It landed in February 2026 as Postgres full-text search, with no extra service. `searchVector` is a generated column:

```sql
to_tsvector('english',
  coalesce("searchContent", '') || ' ' ||
  coalesce("content"->>'title', '') || ' ' ||
  coalesce("content"->>'url', '') || ' ' ||
  coalesce("content"->>'description', ''))
```

Postgres keeps it up to date on every insert, and a GIN index makes it fast. Queries go through `websearch_to_tsquery`, so the search box understands the syntax people already type into search engines: `"view transition"` for a phrase, `-drizzle` to exclude a word. Results are ranked with `ts_rank` and then by time.

{{< figure src="/img/historian/search.jpg" class="wide" alt="Searching for text search -drizzle returns one combined card: the PostgreSQL documentation page on preferred index types for text search, with 50 visits" caption="One query, one combined result, fifty visits." >}}

Full-text search has opinions, and they show up quickly. The English configuration stems words, drops stop words, and treats a URL as a host plus a path. Searching for **postgres** finds nothing in the Postgres docs, because "postgres" stems to `postgr` and the docs only ever say `postgresql`.

{{< figure src="/img/historian/tsvector.svg" class="wide" alt="Diagram: the title and URL of a Postgres docs page become lexemes such as postgresql, document, prefer, index, type, text, search and www.postgresql.org. The query postgres becomes postgr and matches nothing; postgresql matches; text search -drizzle matches; a quoted phrase must appear in order" caption="Real output from to_tsvector. Stemming giveth, stemming taketh away." >}}

I found two bigger problems while writing this post, by running the app against a fresh database.

The extension collects the first 1,000 characters of every page, but it never sets `searchContent`, so that text is stored in the JSON and never indexed. Right now you can only search titles and URLs. Fixing that is one line in the extension and a backfill.

The second is worse. The schema declares a unique index on (contentId, user, type, time), and the Spotify and YouTube syncs rely on it with `ON CONFLICT DO NOTHING` to skip items they've already saved. But the index is declared in a shape Drizzle doesn't pick up, so it never made it into a migration. On a database built from the migrations, the first sync fails with "there is no unique or exclusion constraint matching the ON CONFLICT specification". The GIN index declared right next to it is in a migration, which makes the missing one easy to overlook.

## Where it is

The 2026 version is about 14,000 lines of TypeScript, plus the shadcn components. Besides the timeline and search there's an activity heatmap, a weekly chart, a by-type breakdown, an importer and a CSV script for old browser history, API keys, and docs for self-hosting. The landing page at [historian.archit.xyz](https://historian.archit.xyz/) is up, but I'm not running the API at the moment, so you'll have to self-host to try it.

{{< figure src="/img/historian/home.jpg" class="wide" alt="Historian's landing page: a blackletter headline reading Your History, Unified, Sign In and Create Account buttons, and four feature cards for Unified Timeline, Powerful Search, Auto-Sync and Rich Details" caption="The 2026 landing page. The blackletter font has survived two rewrites." >}}

Three stacks in six years, and every one of them stored a type, a time, an owner and some JSON. Everything around that table turned out to be easy to throw away. Express became Bun, TypeORM became Prisma and then Drizzle, the agents became an extension. That's probably the one thing I'd tell myself in 2020: spend your time on the table and the search, because those are what you'll keep.

The code is at [github.com/arkits/historian](https://github.com/arkits/historian).
