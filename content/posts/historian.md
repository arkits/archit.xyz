+++
title = "Historian: Six Years, Three Rewrites, One Table"
date = "2026-02-18"
thumbnail = "/img/historian/dashboard.jpg"
author = "Archit"
description = "Historian collects what I read, like and listen to into one searchable timeline. It started in the 2020 lockdown, got rebuilt in 2022, and was thrown out and rewritten in 2026. The table it writes to has barely changed."
tags = ["historian", "typescript", "bun", "postgres", "full-text-search", "browser-extension", "dev-log"]
+++

In April 2020, stuck indoors during the first lockdown, I noticed my digital life was scattered across half a dozen disconnected bookmark lists: saved Reddit threads, bookmarked Instagram posts, scrobbled tracks on Last.fm, and starred articles in an RSS reader. Every platform had its own *"Saved"* tab, yet none of them could answer a simple cross-cutting question like *"what was that article I read back in March?"* To fix that, I started **Historian**, a self-hosted personal archive that pulls all of those activity streams into a single chronological timeline inside my own database. Its original README carried a one-word tagline: *#NeverForget*.

Over the six years since, I have thrown out and rewritten the application twice, most recently kicking off 2026 by deleting 65,469 lines of code in a single commit. Across all three eras, though, the core idea and the single Postgres table underneath it barely changed at all.

{{< figure src="/img/historian/dashboard.jpg" class="wide" alt="Historian's 2026 dashboard in a dark theme with a blackletter heading reading Namaste, Demo: counters for total items, content types, this week and today, an activity heatmap, and a recent activity list of pages, songs and videos" caption="The current dashboard, running locally on synthetic demo data. My real browsing history stays out of blog posts." >}}

## Version 1 (2020): scraper scripts and one JSONB column

The original 2020 stack was an Express API backed by TypeORM and Postgres, paired with a bright Material-UI yellow React frontend and a directory full of small polling scripts that I called `agents` (long before LLM agents claimed the word). Each script authenticated against one external service and pulled new items down: an Instagram saved-posts scraper, a Reddit saved-links fetcher, a Last.fm now-playing poller, and an RSS feed archiver. That September, I added a lightweight Chrome extension that passively logged every web page I visited as well.

{{< figure src="/img/historian/2020-timeline.jpg" class="wide" alt="Historian in 2020: a yellow app bar reading Archit, 4322 saved, a search box, a Randomize button, and a list of Last.fm now-playing cards with album art" caption="Mid-2020: 4,322 archived items, plus a Randomize button for stumbling back across old finds." >}}

Every single item, regardless of where it came from, landed in one TypeORM entity:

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

That entire schema is just four fields: a source `type`, a `timestamp`, an owner, and an unstructured `jsonb` payload. A Reddit comment and a Spotify track share virtually no domain fields beyond *"this happened at time T and belongs to me"*, so keeping the relational columns minimal let each integration stash whatever rich metadata it had inside JSON without needing a schema migration for every new source.

## Version 2 (2022): proper OAuth and a monorepo

In mid-2022 I rebuilt Historian cleanly as a TypeScript monorepo: Express and Prisma on the backend, Next.js on the frontend, and official OAuth2 integrations for Reddit, Spotify, and YouTube in place of brittle session scrapers. That rewrite introduced the blackletter wordmark, an activity breakdown chart by source, and an integrations control panel with live *"Test Connection"* health checks:

{{< figure src="/img/historian/2022-dashboard.jpg" class="wide" alt="Historian in 2022: a teal dashboard with an orange header, a line chart of timeline activity by source, system stats showing 2,296 total saved, and columns of recently saved Reddit posts, Spotify plays and YouTube likes" caption="June 2022. Unsurprisingly, Spotify scrobbles dominated the daily volume." >}}

{{< figure src="/img/historian/2022-agents.jpg" alt="The 2022 agents page with cards for Reddit, Spotify and YouTube, each with its last refresh time, total saved, and Connect and Test Connection buttons" caption="Each external integration ran on its own background refresh schedule." >}}

After a handful of commits in late 2022, life moved on and the repository sat completely untouched for three years.

## Version 3 (2026): deleting 65,000 lines to start clean

When I came back to Historian in November 2025, I initially tried reviving the 2022 codebase in place, spending 30 commits patching bit-rotted Reddit OAuth flows, cookie policies, and deployment scripts. By January 4, 2026, it was obvious that nursing a four-year-old Next.js/Prisma monorepo wasn't worth the friction. I landed a single commit titled `"get em outta here"` that deleted 150 files and 65,469 lines, reset the repo to a blank Bun starter the next morning, and had 40 commits of a brand-new application running by bedtime.

The 2026 stack runs on Bun, React 19, tRPC, Drizzle ORM, and `better-auth`, built largely by directing AI coding agents from an `AGENTS.md` spec (easily the fastest way to resurrect a side project that has been collecting dust for three years). Underneath the brand-new stack, the Drizzle `history` table is unmistakably the same 2020 design with two practical additions:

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

Adding `contentId` gives every item a stable upstream identifier within its source so repeated sync runs can deduplicate tracks or videos they've already imported, while `searchVector` finally adds real full-text search, the feature the first two versions never properly finished.

{{< figure src="/img/historian/architecture.svg" class="wide" alt="Diagram: a Chrome and Firefox extension, Spotify OAuth and YouTube OAuth all send items to a Bun server, which writes them into one Postgres history table with a jsonb content column, a generated tsvector with a GIN index, and a unique index; the React app reads it back" caption="Three ingestion sources funneling into one Postgres table." >}}

## Taming noisy browser history in the extension

Today, most day-to-day capture comes from a cross-browser WebExtension running in Chrome and Firefox. Whenever you visit a page (ignoring internal `chrome://` and `about:` URLs), a content script records the URL, page title, referrer, meta tags, active dwell time, and the first 1,000 characters of readable body copy. A background service worker buffers visits locally and flushes batches of up to 50 items every 30 seconds to `/api/extension/import`, authenticated with a personal API key generated in Settings.

Raw browsing logs are notoriously noisy in a timeline: refreshing a pull request, clicking through four chapters of the same documentation site, or tabbing back and forth quickly floods the screen with near-duplicates. To keep the feed readable, the UI offers a **Combine** toggle that collapses consecutive visits occurring on the same domain within five minutes (or sharing >80% title similarity) into a single rolled-up card displaying the total visit count:

{{< figure src="/img/historian/timeline.jpg" class="wide" alt="The history timeline: a date marker for Wednesday, December 9, then cards down a vertical line for a Spotify play, a Hacker News page and a YouTube like, each with a type badge, a visit count and a time" caption="A unified chronological feed across every source, with visit rollups keeping documentation binges compact." >}}

## Postgres full-text search (and two bugs writing this post exposed)

Fast cross-source search was the entire motivation back in 2020, and in February 2026 it finally landed natively inside Postgres without spinning up Elastic or Meilisearch. In Postgres, `searchVector` is defined as a stored generated `tsvector` column:

```sql
to_tsvector('english',
  coalesce("searchContent", '') || ' ' ||
  coalesce("content"->>'title', '') || ' ' ||
  coalesce("content"->>'url', '') || ' ' ||
  coalesce("content"->>'description', ''))
```

Postgres recomputes that vector automatically on every insert or update and indexes it through a `GIN` index. Incoming user queries parse through `websearch_to_tsquery`, giving the search bar familiar search-engine operators out of the box (quoted phrases like `"view transition"` or exclusions like `-drizzle`), ranked by `ts_rank` relevance first and recency second:

{{< figure src="/img/historian/search.jpg" class="wide" alt="Searching for text search -drizzle returns one combined card: the PostgreSQL documentation page on preferred index types for text search, with 50 visits" caption="Querying `text search -drizzle` collapses fifty visits to the Postgres GIN docs into one top hit." >}}

Relying on Postgres's built-in `'english'` dictionary comes with sharp edges that show up quickly on technical bookmarks. English stemming strips suffixes, drops stop words, and tokenizes URLs into hostname and path segments, which leads to amusing blind spots like searching for **`postgres`** and getting zero hits across the official PostgreSQL documentation! Why? Because `'english'` stems `postgres` down to the lexeme `postgr`, whereas the official docs exclusively spell out `postgresql` (which stems to `postgresql`):

{{< figure src="/img/historian/tsvector.svg" class="wide" alt="Diagram: the title and URL of a Postgres docs page become lexemes such as postgresql, document, prefer, index, type, text, search and www.postgresql.org. The query postgres becomes postgr and matches nothing; postgresql matches; text search -drizzle matches; a quoted phrase must appear in order" caption="Actual output from `to_tsvector('english', ...)`. Stemming giveth, and stemming taketh away." >}}

Spinning up a brand-new database from scratch to capture screenshots for this post also uncovered two genuine bugs hiding in the 2026 rewrite:

1. **Extracted page body text wasn't being indexed.** Even though the browser extension diligently scrapes the first 1,000 characters of every article into the `content` JSON blob, it never populated the top-level `searchContent` column during import, meaning full-text search was silently only matching titles, URLs, and meta descriptions. Fixing that takes one line in the import handler plus a quick SQL backfill.
2. **A silently dropped Drizzle unique constraint broke fresh OAuth syncs.** In TypeScript, the Drizzle table definition declares both the `GIN` search index and a composite `UNIQUE` index over `(contentId, userId, type, timelineTime)`, which the Spotify and YouTube sync workers depend on via `ON CONFLICT DO NOTHING` to skip previously imported tracks. Because that composite unique index was written using a builder syntax Drizzle's migration generator ignored, it never made it into the SQL migration files (unlike the `GIN` index declared right beside it). On any freshly migrated database, the very first Spotify sync crashed immediately with `"there is no unique or exclusion constraint matching the ON CONFLICT specification"`.

## Six years, one table

Today the 2026 incarnation of Historian is roughly 14,000 lines of TypeScript (excluding vendored `shadcn/ui` primitives). Alongside the unified timeline and search bar, it includes an annual activity heatmap, weekly volume charts, per-source breakdowns, historical browser-history CSV importers, personal API key management, and self-hosting docs. The project homepage is up at [historian.archit.xyz](https://historian.archit.xyz/) (though I don't run a public multi-tenant API instance right now, so trying it means spinning up the Docker/Bun stack locally).

{{< figure src="/img/historian/home.jpg" class="wide" alt="Historian's landing page: a blackletter headline reading Your History, Unified, Sign In and Create Account buttons, and four feature cards for Unified Timeline, Powerful Search, Auto-Sync and Rich Details" caption="The 2026 landing page. The blackletter display font is the only UI element to survive two full rewrites." >}}

Looking across six years and three completely different JavaScript stacks, every version ended up writing the exact same four things to disk: a type tag, a timestamp, an owner ID, and a blob of JSON. Everything surrounding that table proved disposable: Express gave way to Bun, TypeORM became Prisma and then Drizzle, and fragile scraper scripts turned into OAuth workers and a browser extension. If I could send one piece of advice back to myself in April 2020, it would be to put 90% of the care into the core table schema and full-text search, because six years later those are the only parts you'll keep.

The code lives at [github.com/arkits/historian](https://github.com/arkits/historian).
