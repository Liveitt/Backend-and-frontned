# liveit.

A private, per-account dashboard for time, focus and attention. Warm ink and bone, an editorial
serif, and a single green signal: the focus heatmap.

For a plain-language walkthrough of the stack, data flow and architecture, see [`TECHNICAL.md`](TECHNICAL.md). For the backend map — modules, request payloads, tables, middleware and diagrams — see [`backend/README.md`](backend/README.md).

Liveit is made of clients that talk to one local backend:

- **React web app** — a public landing page with Google sign-in, then the Home overview, Browser analysis, Extension setup, Focus and Settings.
- **Chrome/Edge extension** — counts the active browser tab by hostname and syncs laptop site time to the same backend.
- **Android app — coming soon.** There is no Android app in this release; the browser extension is the only tracker today.
- **FastAPI + PostgreSQL (or SQLite) + Google OAuth** — one private account per Google user, gated by sign-in, with per-user data isolation.

![Landing](docs/screenshots/landing.png)

![Home dashboard](docs/screenshots/home.png)

![Browser analysis](docs/screenshots/browser.png)

![Privacy policy](docs/screenshots/privacy.png)

## What is inside

| Screen | What it does |
| --- | --- |
| **Landing** | The public product page: Google sign-in, a benefit-led feature index, an interactive interface tour, a "designed to stay out of your way" section, the privacy and security section, a launch-ready FAQ, and the legal footer. |
| **Home** `/app` | **Today's plan** (one editable intention, a short goal list, one-tap carry-over of unfinished goals), **Today's browsing budget** (the limit from Settings with a progress bar and a plain-language nudge), the **Browse map** month/4-month/year heatmap — click a square for that day's browsing report — a summary strip (browser average, top site, check-ins, active days), **Where the time went** — the per-site donut — and the **Average day** panel (on-screen split, peak hour, stacked 24-hour chart and category averages with 7D/30D/90D ranges). |
| **Browser** `/app/browser` | Laptop browser time from the extension: period totals and averages, weekday/hour rhythm, a daily chart, an all-sites table with period change, last-used date and active streak, then per-site deep analysis with daily logs, session lengths and visit timelines. Domains only — never full URLs. |
| **Extension** `/app/extension` | Detection and one-click pairing for the browser extension: install steps, connection state, and a fallback for entering a device token by hand. |
| **Focus** `/app/focus` | Pomodoro plus 52/17, deep work and sprint modes, a working timer that logs focus sessions (even if you navigate away mid-block) and switches on the browser focus lock, daily goal progress, plus focus history: total focus, block counts, methods, goal days, streaks, a daily chart and recent completed blocks. |
| **Settings** `/app/settings` | Account and sign-out, the daily focus goal and browsing budget, the late-night window and week start, the focus-mode app and website allowlists, extension connection, full JSON data export, and legal links. |
| **Legal** `/privacy`, `/terms`, `/cookies`, `/data-deletion`, `/accessibility`, `/contact`, `/complaints` | Public, signed-out pages for the privacy policy, terms of service, cookie policy, data-deletion instructions, accessibility statement, operator contact details and the complaints process. |

Legacy URLs from earlier releases (`/sites`, `/browser/all-sites`, `/app/browser/sites`) redirect to the current browser screens.

### Public discovery endpoints

The public pages are pre-rendered by FastAPI so crawlers and link unfurlers get
real metadata instead of the bare SPA shell:

- `GET /robots.txt` — allows the public pages, disallows `/app/` and `/api/`.
- `GET /sitemap.xml` — every public page with canonical URLs.
- `GET /.well-known/security.txt` — responsible-disclosure contact and policy.
  `SECURITY.md` has the full scope and reporting guidance.
- `GET /` and the legal pages — route-specific `<title>`, description,
  canonical, Open Graph tags, `SoftwareApplication` / `WebPage` JSON-LD, and a
  `<noscript>` copy of the page for clients that do not run JavaScript.
- `GET /api/metrics/summary?days=30` — signed-in, aggregate-only usage counts
  (sign-ups, active accounts, paired devices, focus/browser minutes and an
  activation rate). No emails, ids, domains or per-user rows, and results are
  cached for a minute.

Set `PUBLIC_BASE_URL` (for example `https://liveit.site`) when the
canonical origin should not be inferred from the request's `Host` header.

## Run it with Docker

```bash
cp .env.example .env      # optional, but set your timezone here
docker compose up --build
```

Open (single service — FastAPI serves the built UI and the API on one port):

- Liveit: <http://localhost:8180>
- API docs: <http://localhost:8180/docs>
- Health: <http://localhost:8180/api/health>

The app is published on **8180** by default because `8000` is commonly taken. Change `API_PORT` in `.env` if you need another port.

```bash
docker compose down       # stop
docker compose down -v    # stop and remove the local audit/data volume
```

### Deploy to FastAPI Cloud

The repo is linked to the `liveit` FastAPI Cloud app. The production build is
the same single service: Vite output is mirrored into `backend/dist`, and
FastAPI serves it from the `backend` app directory.

```bash
./scripts/deploy.sh        # build the UI and deploy
make deploy                # same thing
make live                  # alias for make deploy
```

The script checks the link, builds the UI, copies `frontend/dist` into
`backend/dist`, checks the backend syntax and runs `fastapi deploy .`. It then
polls `/api/health` and the built asset until the new commit is actually being
served. It only runs `npm ci` when `frontend/node_modules` is missing; use
`./scripts/deploy.sh --dry-run` to preview the steps. `.fastapicloudignore`
keeps the extension, docs and local frontend sources out of the upload and
never uploads `.env` or signing material.

**Hosted domains.** The public home is `https://liveit.site`. The platform
default `https://liveit.fastapicloud.dev` still answers and is treated as an
alias: canonical links, the sitemap, `robots.txt` and Open Graph tags point to
`liveit.site`, and sign-in started on either host finishes on that host once
its callback is registered. For the hosted app set
`FRONTEND_URL=https://liveit.site`, `PUBLIC_BASE_URL=https://liveit.site` and
`CORS_ORIGINS=https://liveit.site` (all three are optional for correctness;
they keep server-side redirects, sitemap and CORS on the new domain). Google
Cloud Console must list `https://liveit.site/api/auth/google/callback` as an
**Authorized redirect URI**; until it does, sign-in from `liveit.site`
bounces once to `FRONTEND_URL` and completes there.

**CI/CD.** Every push and pull request runs
[`.github/workflows/ci.yml`](.github/workflows/ci.yml): it builds the UI, checks
the backend syntax, runs the backend and extension tests, builds all three store
packages, and uploads the tested `frontend/dist` as an artifact. When CI
succeeds on `main`, [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
starts automatically: it deploys that exact tested build with the
`FASTAPI_CLOUD_TOKEN` and `FASTAPI_CLOUD_APP_ID` repository secrets, stamps the
commit SHA into `backend/app/build_info.py`, and waits until `/api/health`
reports that commit and the new UI asset is live. A failed test run blocks the
deploy. You can also start the deploy manually from the **Actions** tab on
`main`. To recreate the secrets or workflow on another machine:

```bash
backend/.venv/bin/fastapi cloud setup-ci --branch main
```

### Database

Set `DATABASE_URL` in `.env` to a PostgreSQL connection string, for example a
Neon pooled URL:

```bash
DATABASE_URL="postgresql://user:password@host/db?sslmode=require&channel_binding=require"
```

The backend uses `psycopg2`, creates the tables on startup, and checks the
connection at `/api/ready`. If `DATABASE_URL` is unset, the backend falls back
to `sqlite:////data/liveit.db` in the Docker volume.

**Set `TZ` to your own timezone on every deployment, including FastAPI Cloud.**
"Today", the heatmap's current day, focus-session days and every report window
are computed in the server's local time, while the browser reports its own local
day. If the server runs UTC (the default) and your browser does not, everything
from 00:00 to your UTC offset — 5.5 hours a day for UTC+5:30 — lands on the
wrong calendar day: yesterday's goals, a "future" today cell and focus minutes
bucketed into the previous day. `TZ=Asia/Kolkata` (etc.) in `.env` or in the
host's environment makes the two clocks agree.

`docker compose down -v` removes the local volume but **does not delete a
PostgreSQL/Neon database**. Delete rows or the database in the provider console
if you need to reset that database. The local volume still holds the audit log.

The database starts **empty** — no sample rows are seeded. Home, Insights, Your
day, Activity and Browser render their interface with zero values and a setup
banner until real usage arrives; `/app/setup` walks through the browser
extension steps.

### Data ownership

Liveit uses one database with per-user isolation. Every data table carries a
`user_id`; reads are automatically filtered to the signed-in account. Each browser gets its own **device token**, bound to a random device identifier on
first use. A token used from a different device is revoked immediately and all
browser sessions are signed out; the owner re-authenticates with Google and
creates new device tokens. A token can only write to the account that owns it.
Each tracker source also writes to its own tables, so a sync from one source
never clears another source:

| Data | Table | Written by |
| --- | --- | --- |
| Future Android daily aggregate | `daily_stats` | Reserved for the future Android app; focus-session logging also writes focus totals |
| Future Android app totals | `app_usage` | Reserved for the future Android app |
| Future Android app sessions | `app_sessions` | Reserved for the future Android app |
| Future Android hourly buckets | `hourly_stats` | Reserved for the future Android app |
| Browser site totals | `browser_usage` | Browser extension ingest only |
| Browser site sessions | `browser_sessions` | Browser extension ingest only |
| Focus timer blocks | `focus_sessions` | Focus timer / focus-session API |
| Goals and intentions | `goals`, `day_plans` | Dashboard |
| Preferences and exemptions | `profile` | Settings |

Future Android ingest replaces only the day's phone rows. Browser ingest replaces only
that day's rows for the sending browser. Focus blocks append to their own table.
`daily_stats` is the derived activity aggregate (phone rows are reserved for
the future Android app); browser time is never mixed into it. Run `make check-storage` for the isolation test, or `make check` to run
every backend suite (endpoint smoke, stats reconciliation, cross-user
isolation/IDOR/rate limiting, storage isolation) plus the extension's
tracking-accounting tests.

The one-time migration from the pre-isolation shared workspace **quarantines**
the old mixed rows under `user_id = -1`. No signed-in account can query them.
The database owner can export or delete those rows directly; they are never
shown in the dashboard, API export or setup status.

### Sign in

Open <http://localhost:8180> for the landing page. The dashboard lives at `/app`.

Google sign-in requires OAuth credentials. Without them, the landing explains that sign-in is not configured; there is no alternate sign-in. To enable sign-in:

1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type **Web application**.
2. Add this **Authorized redirect URI**: `http://localhost:8180/api/auth/google/callback`.
3. Put the client id and secret in `.env`:

   ```bash
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   OAUTH_REDIRECT_URI=http://localhost:8180/api/auth/google/callback
   FRONTEND_URL=http://localhost:8180
   ```

4. Recreate the stack: `docker compose up -d --build`.
5. For production set `SESSION_COOKIE_SECURE=true` behind HTTPS.

If Google shows **Error 400: redirect_uri_mismatch**, the URI in step 2 is not registered
for that client. The value in `OAUTH_REDIRECT_URI` and the **Authorized redirect URI** in
Google Cloud Console must match character for character, including scheme, port and path.
If the OAuth consent screen is still in **Testing**, add the signing-in Google account as a
test user.

#### More than one hostname

The OAuth state cookie is scoped to one host, so sign-in starts and finishes on
the same origin. `FRONTEND_URL` is the canonical one. The hosted Liveit app
answers on both `https://liveit.site` (public home) and
`https://liveit.fastapicloud.dev` (previous address), and trusts both when
`FRONTEND_URL` is one of them; any other deployment only trusts its own
origins. To add another host:

1. Register `https://<host>/api/auth/google/callback` as an **Authorized
   redirect URI** for the client.
2. Add the origin to `CORS_ORIGINS`.
3. Leave `OAUTH_REDIRECT_URI` unset so the callback follows the request host.

Until that callback is registered, sign-in from the new host redirects to
`FRONTEND_URL` once and completes there instead of failing the state check.
On the hosted app, canonical links, the sitemap, `robots.txt` and Open Graph
tags default to `https://liveit.site` even when the request arrives on the old
host; set `PUBLIC_BASE_URL` to override that.

Sessions are HttpOnly cookies (30 days by default). Google sign-in creates an account on first use. Every account has its own isolated data; reads are filtered by session and ingest requires the account&apos;s device token.

### Local run without Docker (no images built on the laptop)

```bash
make run
# builds frontend/dist once, then serves Liveit at http://localhost:8180
```

### Local development (Vite dev on 7180, API on 8180)

```bash
# backend
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
FRONTEND_URL=http://localhost:8180 .venv/bin/uvicorn app.main:app --reload --port 8180

# frontend (second terminal)
cd frontend
npm install
VITE_API_PROXY=http://localhost:8180 npm run dev
# open http://localhost:7180
```

## Android app — coming soon

There is no Android app in this release, and the `android/` module has been
removed from the repository. The backend keeps the phone-ingest endpoints and
tables reserved for the future app, but nothing in the dashboard asks you to
install it. Today the browser extension is the only tracker.

## Browser extension

The `extension/` folder is a Manifest V3 extension for Chrome, Edge and Firefox. It tracks the active browser tab by hostname and posts a cumulative daily aggregate to `POST /api/ingest/browser`. The dashboard reads it at `GET /api/browser` and shows it on `/app/browser`.

Install:

- **Firefox:** open the [Liveit listing on addons.mozilla.org](https://addons.mozilla.org/firefox/addon/liveit/) and choose **Add to Firefox**. It stays installed and updates itself.
- **Chrome:** open the [Liveit listing on the Chrome Web Store](https://chromewebstore.google.com/detail/liveit/obgbgljomgiecamdjhlopehjognoghad) and choose **Add to Chrome**. It stays installed and updates itself.
- **Edge:** until the Edge Add-ons listing is live, download `https://liveit.site/liveit-browser-extension.zip`, unzip it, open `edge://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the unzipped folder (the release zip has no localhost origins). The same build is on the Chrome Web Store.
- **Either browser:** reload the Liveit dashboard. While you are signed in, the extension connects to your account automatically — no token to copy.
- Keep it enabled. It syncs every minute, immediately when a visit ends (tab switch, focus loss or close) and when the dashboard loads or the popup asks. If automatic pairing fails, the extension Settings page still accepts a device token manually.

Automatic pairing only runs from the hosted dashboard (`liveit.site`), localhost, or the backend origin the extension is already paired with — a different site cannot re-point the extension. On another self-hosted dashboard domain, paste a device token from **Settings → Device connection**. Paired device tokens expire after `DEVICE_TOKEN_DAYS` (default 180) days without a sync; an active browser extension renews its own token automatically.

It stores hostnames, minutes, visit count and session start/end times. It does not read page content, full URLs, paths, queries or form data. A browser extension cannot see native desktop apps; those require a desktop agent with operating-system permissions.

On desktop, the dashboard detects the extension and does not let a focus timer start without it; first-time desktop visitors get a dismissible strip suggesting the extension install. While a Liveit focus lock is active, the extension checks the public `/api/focus/lock` state and replaces any non-exempt top-level site with a full-page focus screen. Exempt websites are managed from **Settings → Focus mode → Allowed websites**; a domain also covers its subdomains. The dashboard itself is always allowed. Ending the focus timer releases blocked tabs back to their site.

![Browser extension options](docs/screenshots/extension-options.png)

Browser usage lives in its own tables. Phone tables remain reserved for the future Android app, so a browser sync never overwrites them. See [`extension/README.md`](extension/README.md) for permissions and development details.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness |
| `GET` | `/api/ready` | Readiness: database check, version and uptime |
| `GET` | `/ready` | Non-versioned readiness alias |
| `GET` | `/api/auth/config` | Whether Google sign-in is available |
| `GET` | `/api/auth/google/login` | Starts Google OAuth |
| `GET` | `/api/auth/google/callback` | Google redirect; sets the session cookie |
| `GET` | `/api/auth/me` | Current user or `null` |
| `POST` | `/api/auth/logout` | Clear the session |
| `POST` | `/api/auth/logout-all` | Revoke every session and every device token |
| `GET` | `/api/activity?range=four\|year\|month\|week` | Stats, 4-month/year/month/week block heatmap, today summary, per-app usage |
| `GET` | `/api/apps?days=1..365` | Today's usage rows, range aggregation and weekly/monthly most-used app |
| `GET` | `/api/usage/analysis?days=1..365` | Overall analysis across every app (same shape as the per-app endpoint, including a 14-day open/close timeline) |
| `GET` | `/api/apps/{package}/analysis?days=1..365` | Daily, hourly, weekday, session-length charts, a 14-day open/close timeline, weekday/hour rhythm and recent sessions |
| `GET` | `/api/report?days=1..365` | Overall daily report: 24-hour focus/other averages, first-open and last-close times, sessions and apps per day, per-app daily time, category totals, reels, opens, weekday rhythm and the shared pattern block |
| `GET` | `/api/patterns?days=7..365` | Overall weekday/hour grid, weekday vs weekend averages, consistency, peak/quiet hours, streaks, visit gaps, late-window totals and budget/goal days |
| `GET` | `/api/day/{YYYY-MM-DD}` | One day's activity split, categories, hourly activity and recent sessions (phone rows reserved for the future app) |
| `GET` | `/api/focus/lock` | Current focus lock + app and website exemptions (device-readable) |
| `PUT` | `/api/focus/lock` | Start or stop the browser focus lock (phone support reserved) |
| `GET` | `/api/focus/stats?days=7..365` | Focus history: total blocks and minutes, methods, goal days, streaks, daily/hourly/weekday series and recent blocks |
| `GET` | `/api/goals?day=YYYY-MM-DD` | Goals, intention and progress |
| `POST` | `/api/goals` | Create a goal |
| `PATCH` | `/api/goals/{id}` | Toggle / edit a goal |
| `DELETE` | `/api/goals/{id}` | Remove a goal |
| `PUT` | `/api/intention` | Set the day's intention |
| `POST` | `/api/focus-sessions` | Log a focus session from the Focus timer |
| `POST` | `/api/goals/carry-over` | Copy unfinished goals from the most recent planned day (last 7 days) into today |
| `GET` | `/api/analytics?days=1..365` | Daily series, apps, weekdays, hours, takeaways |
| `GET` | `/api/insights?days=7..90` | Period-over-period comparison: score, focus, opens, late-night movement, category movers, daily trend and habit streaks |
| `POST` | `/api/ingest/usage` | Reserved for the future Android app (requires bound device token) |
| `POST` | `/api/ingest/browser` | Browser extension daily aggregate (requires bound device token, hostnames only) |
| `GET` | `/api/devices` | List this account's device tokens and last-seen times |
| `POST` | `/api/devices` | Create a one-time device token for a browser (or the future Android app) |
| `POST` | `/api/devices/{id}/revoke` | Revoke one device token |
| `POST` | `/api/devices/revoke-all` | Revoke every device token for the account |
| `GET` | `/api/browser?days=1..366` | Browser analysis: sites, categories, timeline, hourly/weekday charts, per-site change/last-used/streak, and weekday/hour rhythm |
| `GET` | `/api/export?days=1..3650` | Private JSON export of daily stats, app/site rows, sessions, focus blocks, goals, plans and preferences |
| `GET` | `/api/setup/status` | Setup checklist: whether browser (and reserved phone) sources have synced, day counts and last sync day |
| `POST` | `/api/feedback` | Send a feedback note (message, optional 1–5 rating, page and platform); stored in the `feedback` table and emailed when SMTP is configured |
| `GET/PATCH` | `/api/profile` | Targets, rhythm window, week start, tracking switches, device sync, focus allowlist  |

## Structure

```text
Liveit/
├── backend/
│   └── app/
│       ├── main.py          # FastAPI app, auth middleware, routers
│       ├── core/            # settings, logging, middleware, audit, health
│       ├── models.py        # SQLAlchemy models
│       ├── focus_split.py   # focus-app vs other-screen classification
│       ├── patterns.py      # shared weekday/hour, consistency, streak and gap analysis
│       ├── seed.py          # empty defaults — no seeded data, no fake text
│       ├── scoring.py       # focus score, heat levels, streaks
│       └── routers/         # auth, activity, insights, patterns, apps, browser, analytics, day, export, goals, focus, ingest, profile, report
├── frontend/
│   └── src/
│       ├── auth.tsx         # session context, /api/auth/me
│       ├── legal.ts         # operator, contact and jurisdiction details
│       ├── components/      # heatmap, sidebar, daily plan, budget, command palette, legal layout…
│       ├── pages/           # Landing, Home, Browser, Extension, Focus, Settings, Legal
│       ├── styles.css       # the warm ink matte design system
│       └── types.ts
├── extension/               # Chrome/Edge MV3 active-tab tracker
│   ├── manifest.json
│   ├── background.js
│   ├── options.html / popup.html
│   └── README.md
├── docker-compose.yml
└── docs/screenshots/
```

## Design

The UI follows the Apple HIG references collected in the referenced
[`dickwu/apple-design-skill`](https://github.com/dickwu/apple-design-skill) (cloned locally to
`.design-rules/`, not part of the running app), plus the design-engineering constraints from
[`ibelick/ui-skills`](https://github.com/ibelick/ui-skills) — baseline UI, motion performance
and accessibility. The full token system and do/don't rules are in [`DESIGN.md`](DESIGN.md). The principles applied:

- **Warm monochrome.** Ink `#171512`, surfaces `#1e1c18` / `#26231f`, bone text
  `#e9e3d9` and an editorial serif for page titles. Green is reserved for the focus
  heatmap (`#0a2313` → `#30d158`).
- **An editorial type pairing.** IBM Plex Serif carries the display and brand voice, IBM Plex Sans
  handles the interface and data, and IBM Plex Mono is a small accent for eyebrows, timestamps,
  code and chart ticks. The mix keeps Liveit from reading like a generic dashboard template.
- **Matte, not glass.** Flat surfaces, one-pixel borders, no gradients, inset highlights,
  glows or backdrop blur.
- **Alive, not animated for its own sake.** A fine film grain, a breathing dot,
  count-up stats, charts that draw in, heatmap months that bloom, a pulsing
  “today” cell and a donut slice that lifts on hover — all brief, compositor-only
  and disabled under reduced motion.
- **Hierarchy before decoration.** Large titles, quiet eyebrows, numbers that carry the page,
  and one primary action per screen.
- **Motion with purpose.** Spring-driven segmented controls and tab pills, staggered card
  entrances, the ring filling, heatmap cells rising row by row, and numbers counting up.
  `prefers-reduced-motion` is honoured through `MotionConfig` and a CSS fallback.
- **Compositor-only and semantic.** Progress fills animate `transform` (never `width`),
  `backdrop-filter` is never animated, and lists use real `ul`/`ol` with `aria-pressed`
  and labelled controls instead of divs-as-buttons.
- **Direct manipulation.** The heatmap opens a day report, the dial switches between circle and
  bar views, goals check in place, the intention is edited inline, and the timer runs without a
  modal.
- **Safe areas and touch targets.** The sidebar respects safe areas and collapses to a bottom
  tab bar below 900px; controls remain keyboard reachable.
- **A sidebar that gets out of the way.** Daily destinations sit first, deeper analysis lives under
  **More**, and a **Search** entry opens the command palette. The footer toggle collapses the 248px
  rail to a 76px icon rail, remembers the choice in local storage, and keeps every item keyboard
  reachable with an accessible label. On mobile the bar keeps only Home, Activity, Focus, Search
  and Settings.
- **Keyboard-first shortcuts.** `⌘K` / `Ctrl+K` opens quick search for pages, apps, sites and
  actions (write today's plan, start a focus block, export), remembers recent pages, and closes
  with `Esc`.
- **Charts as data, not ornament.** The heatmap aggregates by month or day and is the only green
  signal; the Your day report and Activity charts stay monochrome and carry text alternatives
  for screen readers.

The run-time screenshots are in [`docs/screenshots`](docs/screenshots).

## Runtime core

`backend/app/core` is a small, dependency-free infrastructure layer adapted for Liveit:

- **Structured logging** with request ids, timing and one access line per request.
- **Security headers** on every response (`Content-Security-Policy`, `X-Content-Type-Options`,
  `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-*`,
  `X-Permitted-Cross-Domain-Policies`, `X-Robots-Tag` on `/app` and `/api`;
  HSTS on by default in production).
- **CSRF guard** rejects cross-site unsafe requests that carry a session cookie. Device clients
  use a bearer token instead and are exempt.
- **Hashed credentials.** Session tokens and device tokens are stored as SHA-256 hashes, never as
  reusable plaintext. A new device token is shown once. Each token is bound to the first device
  that uses it; a token used from another device revokes every device token and browser session
  for that account immediately. A device token can read only the focus lock and can only *stop* a
  lock — starting one needs a signed-in browser session, and profile reads are session-only now
  that the Android client is gone.
- **Request ids** accepted from `X-Request-ID` or generated, echoed in responses and audit logs.
- **In-memory rate limiting** (600 requests/minute generally, 120/minute for auth, ingest, feedback
  and token rotation) with `X-RateLimit-*` headers and a `429` JSON response. Feedback is also
  capped at five notes per account per hour, and request bodies above 2 MB are rejected before
  parsing. Liveness and assets are
  excluded; readiness keeps a budget because it queries the database.
- **API docs are disabled in production** to reduce exposed surface area.
- **Readiness** at `GET /api/ready` and `/ready`: checks the configured PostgreSQL or SQLite
  database and reports the API version/uptime. `GET /api/health` remains the liveness endpoint for Docker.
- **Structured errors** with both `detail` (existing clients) and `error.code/message/request_id`.
- **Audit log** at `AUDIT_LOG_PATH` (default `/data/audit.jsonl` in Docker): sign-in, sign-out,
  focus-lock changes and focus allowlist changes. Tokens and request bodies are never logged.
- **Optional compression and trusted-host checks** via environment settings.

The adapted core deliberately keeps Liveit's **Google OAuth + PostgreSQL/SQLite** architecture. It
does not bring in the original project's JWT/MFA/Turso/Redis stack. The copied `backend/core` folder was only
compiled bytecode; it has been removed, and the source now lives at `backend/app/core` so the Docker
`backend/app` mount includes it.

Configuration knobs are in `.env.example`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `dev` | `dev`, `staging`, `prod` or `test` |
| `LOG_LEVEL` | `INFO` | Python log level |
| `LOG_JSON` | `false` | JSON logs instead of plain lines |
| `TRUSTED_HOSTS` | derived in prod | Comma-separated Host allowlist; explicitly setting it (including empty) overrides the production default derived from `FRONTEND_URL`/`PUBLIC_BASE_URL`/`CORS_ORIGINS` |
| `SECURITY_HEADERS` | `true` | Add hardening headers |
| `HSTS_ENABLED` | `true` in prod | Send HSTS; enable only behind HTTPS |
| `RATE_LIMIT_ENABLED` | `true` | Enable the in-process limiter |
| `RATE_LIMIT_PER_MINUTE` | `600` | Requests per client IP per window |
| `RATE_LIMIT_SENSITIVE_PER_MINUTE` | `120` | Auth, ingest and token-rotation limit |
| `AUDIT_LOG_ENABLED` | `true` | Write audit events |
| `AUDIT_LOG_PATH` | `/data/audit.jsonl` | Docker path on the data volume |
| `DEVICE_TOKEN_DAYS` | `180` | Sliding inactivity expiry for paired device tokens |
| `FEEDBACK_EMAIL_TO` | `crzyfprojects@gmail.com` | Feedback inbox |
| `SMTP_HOST` / `SMTP_PORT` | empty / `587` | SMTP relay for feedback email |
| `SMTP_USER` / `SMTP_PASSWORD` | empty | SMTP login (Gmail needs an App Password) |
| `SMTP_FROM` / `SMTP_STARTTLS` | empty / `true` | Sender address and TLS upgrade |
| `PUBLIC_BASE_URL` | inferred | Canonical origin for sitemap and Open Graph |
| `GOOGLE_SITE_VERIFICATION` | empty | Search Console meta-tag token |
| `BING_SITE_VERIFICATION` | empty | Bing Webmaster meta-tag token |

Feedback from the Settings card and the one-time dashboard prompt is always
stored in the `feedback` table. When `SMTP_HOST`, `SMTP_USER` and
`SMTP_PASSWORD` are set, each note is also emailed to `FEEDBACK_EMAIL_TO`;
otherwise it stays in the database and the API still returns success. For
Gmail, enable 2-Step Verification and create an App Password at
<https://myaccount.google.com/apppasswords>. If email is not configured, read
stored notes directly:

```sql
SELECT id, email, rating, message, page, platform, created_at
FROM feedback ORDER BY id DESC;
```

The limiter is per process. Liveit runs one Uvicorn worker, so this is a real global limit; if you
scale to multiple workers, use a shared limiter or set `RATE_LIMIT_ENABLED=false`.

**Behind a reverse proxy, set `TRUST_PROXY_HEADERS=true`.** With it off (the default) every
request appears to come from the proxy's address, so all visitors — including the extension's
minute-by-minute sync — share one rate-limit bucket and a modest flood of `/api/auth` requests
can 429 sign-in and sync for everyone. Only enable it when the proxy appends `X-Forwarded-For`;
the app uses the rightmost hop, never the client-controlled left edge.

## Search engines

Public pages are server-rendered for crawlers: each route gets its own title,
description, canonical, Open Graph tags, JSON-LD and a `<noscript>` copy of the
real content. `/robots.txt` allows the public pages and disallows `/app/` and
`/api/`; `/sitemap.xml` lists `/`, `/about` and the legal pages. The landing
page also emits `SoftwareApplication`, `WebSite`, `Organization` and `FAQPage`
structured data.

Being crawlable is not the same as being ranked. For a new domain:

1. Open [Google Search Console](https://search.google.com/search-console) and
   add `https://liveit.site/` as a URL-prefix property.
2. Verify it. Either use the DNS record (no deploy needed) or copy the HTML tag
   token into `GOOGLE_SITE_VERIFICATION` in the production environment.
3. Submit `https://liveit.site/sitemap.xml`, then use **URL
   inspection → Request indexing** for `/` and `/about`.
4. Add the site to [Bing Webmaster Tools](https://www.bing.com/webmasters)
   (`BING_SITE_VERIFICATION`) or import the Search Console property.
5. Earn a few real links — the Mozilla Add-ons listing already points here;
   link the site from any profile or project page you own.

Expect indexing to take days and ranking to take weeks. “Liveit” is a crowded
brand term (`liveit.me` and others rank for it), so the site is most likely to
surface first for phrases such as **“Liveit screen time tracker”**, **“Liveit
focus app”** or **“Liveit browser extension”**. Search Console is the only
place that shows whether Google has actually indexed the pages.

## Data and privacy

- **Public legal pages.** `/privacy`, `/terms`, `/cookies`, `/data-deletion`,
  `/accessibility` and `/contact` are available without signing in. The landing footer and
  Settings link to them.
- **Cookies only for sign-in.** `liveit_session` keeps the session; `liveit_oauth_state` protects
  the Google redirect. Both are HttpOnly and SameSite=Lax. There are no analytics, advertising or
  cross-site tracking cookies. Interface preferences use local storage only:
  `liveit.sidebar.collapsed`, `liveit.sidebar.explore`, `liveit.recent-pages`, `liveit.cookies.ack`,
  `liveit.focus.pending`, `liveit.focus.paused`, `liveit.pair.backoff`,
  `liveit.extension.skip`, `liveit.donated` and `liveit.feedback.*`
  (plus sessionStorage `liveit.chunk-retry`). API responses are cached in memory only, not localStorage.
- **Google sign-in gates the web app.** Sessions are HttpOnly cookies; CORS is limited to the
  configured frontend origins. Set `SESSION_COOKIE_SECURE=true` before exposing a real deployment
  over HTTPS.
- **Per-user isolation.** Every tracked row belongs to the account that wrote it. The
  dashboard filters reads by session, and ingest requires a per-user device token, so a
  modified extension cannot read or overwrite another account's usage.
- **No sample rows.** Each account begins empty by design. Home and Activity show a setup prompt
  until real usage arrives; `/app/setup` explains the browser extension steps and device token.
- The browser ingest endpoint (and the phone endpoint reserved for the future
  Android app) requires the account's device token (`X-Liveit-Token` or
  `Authorization: Bearer`) plus the random install id (`X-Liveit-Device`). A token
  is bound to the first install that uses it. Revoke a lost device in Settings, or
  revoke all devices at once; revoked tokens stop syncing instantly.
- The browser extension records hostnames only, never full URLs or page content.
- Future Android data and browser data are separate records. The extension replaces the
  laptop’s daily site list without touching phone tables. Delete the PostgreSQL rows or the
  SQLite volume to start from empty again.

## Legal before publishing

The legal pages are structured templates for this exact app, not legal advice. Before publishing
a public instance:

1. Open `frontend/src/legal.ts` and replace the operator name, contact addresses, jurisdiction and
   minimum age with your real details.
2. Check the cookie and local-storage tables against what your deployment actually sets. The
   cookie defaults are `liveit_session` (30 days) and `liveit_oauth_state` (10 minutes). Local
   preferences are listed in `frontend/src/pages/Legal.tsx`; API response caching is memory-only.
3. If you add analytics, embeds, payments or a cloud database, update the privacy and cookie pages
   and, where required, add consent controls.
4. Have a qualified lawyer review the pages for your jurisdiction. Consumer rights and mandatory
   privacy law cannot be contracted away.
5. Keep HTTPS enabled (`SESSION_COOKIE_SECURE=true`) and back up the configured PostgreSQL
   database or the SQLite volume if the instance contains data you need to retain.

## Known limits

- PostgreSQL (Neon) or SQLite and a single process are deliberate. Everything is sized for one
  person, not a team.
- The Firefox build is published on addons.mozilla.org and the Chrome build on the Chrome Web Store; Edge still uses the unzipped release package until its Add-ons listing is approved. A browser extension only sees browser tabs, not native desktop apps such as Excel or Finder.
- Google OAuth requires a Google Cloud OAuth client and an authorized redirect URI; without it,
  the landing says sign-in is not configured until credentials are added.
- Authentication is per account. Data rows are scoped by `user_id`, and ingest requires a per-user device token; a stolen or modified client can only affect the account whose token it holds.

## License

All rights reserved. The Liveit source in this repository is proprietary — see [`LICENSE`](LICENSE) for the full terms. Personal use of a running Liveit instance is free; copying, redistributing, reselling or publicly forking this code requires written permission from the operator (contact: crzyfprojects@gmail.com).
