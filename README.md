# OpenExperiments

A platform for hypothesis generation, crowdsourced ranking, and empirical testing. OpenExperiments bridges AI-generated hypotheses with human evaluation and real-world experimentation.

## Features

- **Hypothesis Submission & Discovery** — Browse, submit, and star research hypotheses
- **Arena Ranking** — Elo-based pairwise voting to surface the best hypotheses
- **Experiment Tracking** — Link hypotheses to experiments with statistical results
- **Problem Statements** — Organize hypotheses around key research questions
- **Datasets** — Browse datasets available for experimentation
- **Google OAuth** — Authentication with session management
- **Researcher Profiles** — Track contributions per user

## Tech Stack

| Layer      | Tech                                      |
| ---------- | ----------------------------------------- |
| Framework  | Next.js 15.5.2 (App Router, Edge Runtime) |
| Deployment | Cloudflare Pages                          |
| Database   | Cloudflare D1 (SQLite) via Drizzle ORM    |
| Auth       | Arctic (Google OAuth)                     |
| Styling    | Tailwind CSS v4                           |
| Language   | TypeScript                                |

## Project Structure

```
├── src/
│   ├── app/
│   │   ├── api/                  # Edge API routes
│   │   ├── arena/                # Pairwise voting UI
│   │   ├── data/[id]/            # Dataset detail
│   │   ├── experiments/[id]/     # Experiment detail
│   │   ├── explore/              # Hypothesis browser
│   │   ├── hypothesis/[id]/      # Hypothesis detail
│   │   ├── profile/[id]/         # User profile
│   │   └── submit/               # Submit a hypothesis
│   ├── components/               # Shared React components
│   ├── db/
│   │   ├── index.ts              # D1 client (getCloudflareContext)
│   │   └── schema.ts             # Drizzle schema
│   └── lib/
│       ├── api.ts                # Client-side fetch helpers
│       ├── auth.ts               # Session resolution
│       └── types.ts              # Shared TypeScript interfaces
├── drizzle/migrations/           # SQL migration files
├── mcp-server/                   # MCP server (separate package)
├── scripts/seed.sql              # Real CMV + ICLR catalog (no mock research results)
├── scripts/catalog.sql           # Idempotent existing-database catalog update
├── scripts/seed-demo.sql         # Optional mock fixtures for disposable demo DBs
├── wrangler.toml                 # Cloudflare config
└── next.config.ts                # Next.js config
```

## Traffic analytics (free-first, opt-in)

The website has two separate measurements: **Cloudflare Web Analytics** for
JavaScript-observed browser page views/performance, and **Workers Analytics Engine**
for sampled arrivals at existing dynamic research pages and read APIs. Neither
proves human identity. Do not add the two counts together or infer agent counts by
subtracting browser views from request totals. MCP telemetry and contribution
funnels are not implemented.

Custom actor classes are `agent_declared`, `ai_bot_likely`, `other_bot_likely`,
`human_likely`, and `unknown`. Agent headers and crawler signatures are spoofable.
Headless browsers can execute JavaScript; ordinary HTTP clients are not necessarily
LLMs. Conflicting evidence remains unknown. `source=chatgpt` is referral attribution,
**not** proof that an agent made the request.

### Production activation

Collection is disabled by default; no account resources are provisioned by local
builds. Activation/deployment requires an explicit operator action:

1. Keep the `TRAFFIC_ANALYTICS` binding in `wrangler.toml`. Analytics Engine creates
   `openexperiments_traffic` on the first production write. Set `ANALYTICS_ENABLED`
   to `"true"` in the production Wrangler configuration and retain a valid
   `ANALYTICS_SAMPLE_RATE` such as `"1"` or `"0.1"`. Use `"false"` in preview config.
   Wrangler-configured variables are authoritative; do not assume dashboard edits
   override them. Local and preview hostnames are excluded independently.
2. Create a Web Analytics site for `openexperiments.ai` and copy its public beacon
   token into build-time `NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN`. **Disable automatic
   Pages/proxy beacon injection** and use this manual installation only, so the
   browser privacy precheck is applied and views are not duplicated. Rebuild after
   changing the public token. Without it, no manual beacon loads.
3. Deploy through the normal website workflow only after checking production
   adapter output and account-wide quotas. Verify requests, then query the dataset.
   Test initial loads and Next.js client navigation in the Web Analytics dashboard;
   do not invent custom page-view beacons to compensate for unverified behavior.

The discovery files link to `/terms`, `/terms#research-license`, and `/cookies`.
Those pages live on the separate `legal/terms-cookies-policy` branch; include that
branch's reviewed legal changes in the release before publishing these links.
`llms-full.txt` describes public pages, read API parameters, identification,
attribution, licensing, and measurement limitations. It grants no crawling or
authentication permissions beyond the existing policies.

The server only writes on `openexperiments.ai` and `openexperiments.pages.dev`.
Extend `ANALYTICS_HOSTS` deliberately if the production hostname changes. Privacy
opt-outs (`Sec-GPC: 1` or `DNT: 1`) exclude custom events. The manual browser loader
checks GPC/DNT before loading Cloudflare's script. This does not assert what an
automatically injected script honors or retract vendor data already sent.

**Custom event privacy:** no IPs/hashes, visitor/session/user IDs, auth headers,
request bodies, raw user-agent strings, query text, full URLs, or object IDs are
stored. Routes use templates; sources/providers/referrers use bounded buckets.
Cloudflare Web Analytics is a separate vendor-managed browser product that may
process page URL/referrer information; review its current privacy documentation
and site URL content before enabling it. Custom exclusions do not control the
vendor's event schema.

### Agent contract and attribution

`/llms.txt` and `/.well-known/agent-contract.json` describe the voluntary v1
convention. Robots permissions are unchanged: public pages are allowed, `/api/`
and `/complete-profile` remain disallowed for crawling.

```bash
curl 'https://openexperiments.ai/explore?source=claude' \
  -H 'X-OpenExperiments-Actor: agent' \
  -H 'X-OpenExperiments-Agent: claude' \
  -H 'X-OpenExperiments-Contract: 1'
```

`source` takes precedence over `utm_source`, then a normalized referring-site
category, then `direct_or_unknown`. Well-formed unknown labels become `other`;
malformed, oversized, and duplicate values are ignored and flagged. Internal
referrers do not imply a remembered acquisition source. Attribution is not
persisted with cookies/localStorage or appended to internal links.

Headers do not grant permissions or authenticate an agent. Respect source rights,
robots rules, access controls, caching, supported conditional requests, and actual
429/Retry-After responses.

### Reporting and coverage

Use Cloudflare's Web Analytics dashboard for the browser baseline. For custom
request data, use an operator-only **Account Analytics Read** token, never a public
environment variable or committed credential:

```bash
node scripts/traffic-report.mjs actors 7 --sql
# With CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_READ_TOKEN in the shell:
node scripts/traffic-report.mjs actors 7
node scripts/traffic-report.mjs providers 7
node scripts/traffic-report.mjs sources 7
node scripts/traffic-report.mjs routes 7
node scripts/traffic-report.mjs responses 7
```

Actors/providers/sources report document requests only. Routes separate document,
API, RSC, prefetch, and HEAD requests. Responses reports observed read API handler
statuses and latency buckets. The seven instrumented read APIs record once in a
shared handler wrapper instead of recording again in middleware. Status is the
returned `Response.status`; thrown handlers are `handler_error`, not an assumed
HTTP 500. Handler timing ends when a Response is returned and excludes middleware,
body streaming, and network delivery. Page middleware can only observe arrivals,
so page status/latency are `not_observed`, never a fabricated 200 or page-load time.
A document request does not establish a rendered page or unique visitor.

Schema v2 retains `blob1..12`: version, kind, route template, method, actor, evidence,
provider, purpose, source, attribution basis, referrer category, validation.
`blob13` is response status (`not_observed` for page arrivals, `handler_error` for
thrown handlers); `blob14` is handler latency (`lt_50ms`, `50_199ms`, `200_999ms`,
`gte_1000ms`, or `not_observed`). Raw duration is not stored. Existing reports
include both v1 and v2 rows; responses reports only v2 API rows.
`double1` is application inclusion probability; `index1` is request kind.
Estimates use `SUM(_sample_interval / double1)` to account for both application
sampling and Analytics Engine storage sampling. `COUNT()` is retained sample rows,
not total requests. Sampling rates appear in each report.

Static responses, CDN responses served before application execution, blocked/
challenged requests, privacy opt-outs, and quota-related losses may be unobserved.
The middleware matcher does not add a catch-all or instrument static assets.
Existing adapter routing still determines which requests invoke Pages Functions;
do not assume every public asset already bypasses the Worker. Database query-cache
hits are different from pre-execution CDN hits and can still be counted.

Missing production configuration/bindings and synchronous write failures emit
bounded warnings (once per operation per isolate) without request data and without
changing application responses. Analytics Engine background ingestion has no
per-event acknowledgement: confirm data in the dataset. Zero rows, missing data,
or a disabled collector must not be interpreted as zero traffic.

### Free budget and future additions

As documented November 25, 2026, Workers/Pages Functions Free share **100,000 dynamic
requests/day** at account level with 10 ms CPU per invocation. Analytics Engine
publishes **100,000 points/day**, **10,000 read queries/day**, and **three months**
retention. Its pricing page currently says usage is not yet billed; this is not a
promise of permanent unlimited free service.

Keep expected writes below 80,000/day as an operating target, reserving headroom
and accounting for other account workloads. Reduce the configured inclusion
probability before projected writes approach that target. This is not a globally
enforced cap; isolate-local counters cannot provide one. Inspect Cloudflare usage
and warnings regularly. **Sampling does not reduce Worker invocations**: approaching
the shared request limit needs a separate caching/traffic-control decision or an
explicitly approved paid upgrade. Exceeding it can affect website availability.

Later additions, requiring separate scope/privacy/budget decisions: MCP tool-call
provenance and deduplication; successful submissions/votes/results and funnels;
full static/CDN HTML coverage through edge instrumentation or available request
logs; verified bot signals and abuse controls; private dashboards; longer-lived
aggregate exports; paid capacity. These are not implemented.

References: [Web Analytics setup](https://developers.cloudflare.com/web-analytics/get-started/),
[Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/),
[retention/limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/),
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[bot score availability](https://developers.cloudflare.com/bots/concepts/bot-score/).

## Local Development

### 1. Install dependencies

```bash
npm install
```

### 2. Set up environment variables

```bash
cp .env.example .env
```

Fill in `.env`:

```env
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
APP_URL=http://localhost:3000
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_D1_DATABASE_ID=...
```

Get Google OAuth credentials at [console.cloud.google.com](https://console.cloud.google.com) — add `http://localhost:3000/api/auth/google/callback` as an authorized redirect URI.

### 3. Set up local D1 database

```bash
npm run wrangler -- d1 migrations apply openexperiments-db --local
npm run wrangler -- d1 execute openexperiments-db --local --file=scripts/seed.sql
```

### 4. Start the dev server

```bash
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000).

The development server uses `.next-dev` so production builds in `.next` do not
interrupt it. Set `NEXT_DIST_DIR` to override the output directory when needed.

### Persuasion launch review

Prepare a separate review database from the submitted OSF study JSON and registration
ledgers in `~/GitHub/browser-agent`. This imports 35 CMV ledger entries and 22 ICLR
registrations, retaining secondary hypotheses and analysis plans. Drafts without
registration links (`study-24`, `study-27`, `study-30`) are excluded.

```bash
node scripts/research-catalog.mjs
node scripts/launch-catalog.mjs --source-root ~/GitHub/browser-agent
npm run wrangler -- d1 migrations apply openexperiments-db --local --persist-to=.wrangler/launch-review
npm run wrangler -- d1 execute openexperiments-db --local --persist-to=.wrangler/launch-review --file=.wrangler/launch-review/seed.sql
LOCAL_D1_STATE_DIR=.wrangler/launch-review/v3 NEXT_DIST_DIR=.next-launch npm run dev -- --hostname 127.0.0.1 --port 3001
```

Optional `--status-file <path>` accepts a JSON array of public OSF API checks
(`study`, `id`, `public`, `registered`, `withdrawn`, or `http_status`). A submitted ICLR
JSON must match its source manifest's SHA-256; missing or modified source files fail
the import explicitly.

Wrangler appends `v3` to `--persist-to`; Next's platform proxy expects the actual
storage directory, so `LOCAL_D1_STATE_DIR` includes that suffix.
Open [http://localhost:3001](http://localhost:3001) for review. Use `localhost`,
not `127.0.0.1`, as the browser origin: Next development requests use the former,
and arena voting rejects mismatched origins.

The generated SQL and source snapshot stay in gitignored `.wrangler/launch-review`.
They are **local review material, not a production seed**: CMV registrations are
listed as private/embargoed in the ledger and cannot currently be verified publicly;
`study-26` is also listed in the pending section and its `26mah` link returns 404.
Resolve that entry and publication permission before public launch. The public ICLR
ledger has 19 primary and three separately registered exploratory studies.

All imported hypotheses are proposed/live; submitted studies are running/under test,
as confirmed by the team, with no
invented results, evidence scores or arena votes. Plans refer to prospective
collections, not the historical datasets as if they were confirmatory data.
The arena starts with a deterministic ring of same-question pairs, covering every
hypothesis without inventing votes or comparing CMV against ICLR.
The import is insert-only for hypotheses/plans and preserves existing lifecycle state
and user edits when rerun. Do not use the existing mock database for this review.
No production data, OSF registrations or embargo settings are changed.

To correct an existing review database that still shows these studies as planned,
regenerate the launch catalog and apply `.wrangler/launch-review/activate.sql`.
It advances only the exact imported planned studies to running, records a new
experiment version, and preserves completed studies and previous plan snapshots:

```bash
npm run wrangler -- d1 execute openexperiments-db --local --persist-to=.wrangler/launch-review --file=.wrangler/launch-review/activate.sql
```

Running means the study is under test, not that its hypothesis has passed empirical
validation. Registration visibility/approval and research execution state are separate.

## Database

### Schema

| Table                        | Purpose                    |
| ---------------------------- | -------------------------- |
| `users`                      | Registered users           |
| `sessions`                   | Auth sessions              |
| `hypotheses`                 | Core hypothesis records    |
| `problem_statements`         | Research questions         |
| `datasets`                   | Available datasets         |
| `dataset_problem_statements` | Many-to-many join          |
| `experiments`                | Linked experiments         |
| `experiment_versions`        | Versioned experiment plans |
| `experiment_results`         | Statistical results        |
| `comments`                   | Hypothesis comments        |
| `arena_matchups`             | Pairwise matchup records   |
| `arena_votes`                | Per-user votes             |
| `stars`                      | User stars on hypotheses   |

### Migrations

Generate a migration after editing `src/db/schema.ts`:

```bash
npx drizzle-kit generate
```

Apply locally:

```bash
npm run wrangler -- d1 migrations apply openexperiments-db --local
```

Apply to production:

```bash
npm run wrangler -- d1 migrations apply openexperiments-db --remote
```

### Query the database

```bash
# Local
npm run wrangler -- d1 execute openexperiments-db --local --command="SELECT COUNT(*) FROM hypotheses"

# Remote
npm run wrangler -- d1 execute openexperiments-db --remote --command="SELECT COUNT(*) FROM hypotheses"
```

### Real problem statements and datasets

The curated catalog contains **CMV counterargument persuasion** and **ICLR peer-review
rebuttal persuasion**, linked to
[Harini/changemyview_data](https://huggingface.co/datasets/Harini/changemyview_data) and
[Harini/iclr_reviews](https://huggingface.co/datasets/Harini/iclr_reviews).
Metadata, selected analysis variables, split sizes, and limitations are recorded from
the dataset cards verified on November 5, 2026, with revision hashes in the catalog.
The website registers these research instruments; it does not copy their multi-gigabyte
CSV files into D1.

CMV has 572,119 training, 6,000 random-holdout, and 116,472 temporal-holdout rows.
ICLR has 44,126 training and 11,099 test reviews from 2024 and 2025. Its `label`
records **any** rating change, including decreases; it cannot recover the planned
ICLR 2027 `improved` outcome because final ratings are not exported. ICLR 2026 is
excluded because its discussion was frozen and ratings were reset after a security
incident. Prospective studies are separate from the historical datasets: ICLR studies
plan to test on a future conference cycle, and CMV studies on posts created after
registration. Neither HF card specifies a dataset-wide license. OpenReview comments
and metadata are subject to its [terms](https://openreview.net/legal/terms), while
ICLR and Reddit content may have additional rights and conditions.

Dataset detail pages render links and inline code in scientific characterization text,
and display one-variable-per-line definitions as semantic HTML definition lists.

Edit `src/lib/data/research-catalog.json`, then regenerate the SQL:

```bash
node scripts/research-catalog.mjs
node scripts/research-catalog.mjs --check
```

For an existing local database:

```bash
npm run wrangler -- d1 execute openexperiments-db --local --file=scripts/catalog.sql
```

Apply the same file with `--remote` when intentionally updating production. This
upserts both instruments, merges the old CMV conversational question into `ps-1`,
retires the three exact original mock questions, and recomputes hypothesis counts.
It preserves user-submitted catalog entries and does not delete hypotheses,
experiments, results, or votes. Existing mock research records therefore remain
mock until separately replaced; dataset registration does not validate them.
Non-CMV hypotheses retain their question text even when its mock catalog entry is
retired. Fresh databases seeded with `seed.sql` contain no mock research records.
No schema migration is needed for this catalog-only update.

The optional `seed-demo.sql` is only for a fresh disposable demo database and must
be applied **before** `seed.sql` to replace its obsolete mock catalog. Do not apply
it to an existing or production database. Database updates do not purge Cloudflare
HTTP or edge-query caches; cached pages can remain stale until their TTL expires
(up to one hour for problem-statement API responses).

## Deployment

### Automatic (recommended)

The repo is connected to Cloudflare Pages. Every push to `main` triggers a production deploy automatically.

Build settings:

- **Build command**: `npx @cloudflare/next-on-pages`
- **Build output directory**: `.vercel/output/static`

### Manual

```bash
npm run deploy
```

This runs `npx @cloudflare/next-on-pages` then deploys via wrangler.

### First-time setup

See the steps below if setting up a new Cloudflare environment from scratch.

**1. Create D1 database**

```bash
npm run wrangler -- d1 create openexperiments-db
# Copy the database_id into wrangler.toml
```

**2. Run migrations and seed**

```bash
npm run wrangler -- d1 migrations apply openexperiments-db --remote
npm run wrangler -- d1 execute openexperiments-db --remote --file=scripts/seed.sql
```

**3. Create Pages project and set secrets**

```bash
npm run wrangler -- pages project create openexperiments --production-branch main
npm run wrangler -- pages secret put GOOGLE_CLIENT_ID --project-name openexperiments
npm run wrangler -- pages secret put GOOGLE_CLIENT_SECRET --project-name openexperiments
npm run wrangler -- pages secret put APP_URL --project-name openexperiments
```

**4. Bind D1 to Pages**

In the Cloudflare dashboard: Pages → openexperiments → Settings → Functions → D1 database bindings → add `DB` → `openexperiments-db`.

**5. Deploy**

```bash
npm run deploy
```

### Rollback

```bash
npm run wrangler -- pages deployment list --project-name openexperiments
npm run wrangler -- pages deployment rollback <DEPLOYMENT_ID> --project-name openexperiments
```

## MCP Server

The `mcp-server/` directory is a standalone Model Context Protocol server exposing the platform's API as tools for AI assistants.

```bash
cd mcp-server && npm install && npm run build
```

Configure with `OPENEXPERIMENTS_API_URL` pointing to the running app.

## Environment Variables

| Variable                    | Required  | Description                                        |
| --------------------------- | --------- | -------------------------------------------------- |
| `GOOGLE_CLIENT_ID`          | Yes       | Google OAuth client ID                             |
| `GOOGLE_CLIENT_SECRET`      | Yes       | Google OAuth client secret                         |
| `APP_URL`                   | Yes       | Base URL (no trailing slash)                       |
| `CLOUDFLARE_ACCOUNT_ID`     | CI only   | Cloudflare account ID                              |
| `CLOUDFLARE_API_TOKEN`      | CI only   | API token with Pages + D1 write permissions        |
| `CLOUDFLARE_D1_DATABASE_ID` | Reference | D1 database UUID                                   |
| `DB`                        | Runtime   | D1 binding (set in Cloudflare dashboard, not .env) |

## Troubleshooting

**"Database binding not found"** — Check the D1 binding (`DB`) is configured in Cloudflare Pages → Settings → Functions and that `wrangler.toml` has the correct `database_id`.

**OAuth redirect mismatch** — Verify `APP_URL` matches your deployment URL exactly and the redirect URI in Google Cloud Console matches `${APP_URL}/api/auth/google/callback`.

**Build fails with edge runtime error** — All non-static pages must export `export const runtime = "edge"`. Check the failing route.

**`npx wrangler` not found** — Use `npm run wrangler -- <command>` instead (local wrangler binary path issue).

## Contributing

- All API routes must export `export const runtime = "edge"`
- Database queries must use Drizzle ORM — no raw SQL in application code
- New schema changes require a migration: `npx drizzle-kit generate`
- TypeScript strict mode is on — no `any`, no suppressed errors

## License

MIT
