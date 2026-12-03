# liveit.

A private, per-account dashboard for time, focus and attention. Warm ink and bone, an editorial
serif, and a single green signal: the focus heatmap.

For a plain-language walkthrough of the stack, data flow and architecture, see [`TECHNICAL.md`](TECHNICAL.md).

Liveit is made of two clients that talk to one local backend:

- **React web app** — a public landing page with Google sign-in and a read-only live demo, then the Home overview, Insights, Your day report, Activity, Browser, Focus and Settings.
- **Kotlin Android app** — Today, Apps, Focus and Settings; counts screen time, app opens, touch interactions and reels, then syncs to the same FastAPI backend.
- **Chrome/Edge extension** — counts the active browser tab by hostname and syncs laptop site time to the same backend.
- **FastAPI + PostgreSQL (or SQLite) + Google OAuth** — one private account per Google user, gated by sign-in, with per-user data isolation.

![Landing](docs/screenshots/landing.png)

![Home dashboard](docs/screenshots/home.png)

![Your day report](docs/screenshots/your-day.png)

![Browser analysis](docs/screenshots/browser.png)

![Day report from a heatmap cell](docs/screenshots/day-detail.png)

![Privacy policy](docs/screenshots/privacy.png)

## What is inside

| Screen | What it does |
| --- | --- |
| **Landing** | The public product page: Google sign-in, a real dashboard showcase with floating UI details, a complete feature index, an interactive six-screen interface tour, a closer-look bento (focus map, average day, open→close timeline, timer and Android tracker), an architecture flow, privacy, an FAQ, and the legal footer. |
| **Live demo** `/demo` | A public, read-only sample workspace reachable without sign-in. Four tabs — Overview, Insights, Activity and Browser — show a populated focus map, week-over-week insights, an app usage table and laptop-site analysis using example data, with a “Start with Google” path into the real dashboard. |
| **Home** `/app` | A simple view by default: **Today's plan** (one editable intention, a short goal list, one-tap carry-over of unfinished goals), **Today's balance** (focus goal and screen budget with a plain-language nudge), the 4-month focus heatmap, summary strip and top apps. **Detailed view** restores the weekday/hour rhythm, the circular breakdown and the complete Average day. A `>` control expands the heatmap to the full year, and any day opens its report. |
| **Insights** `/app/insights` | Week-over-week analysis: a focus-score hero, phone/focus/reels/opens/other-screen/late-night comparisons, automatic “what stands out” notes, a period weekday/hour rhythm grid, a daily current-vs-previous chart, app and category movers, late-night hours and top apps, focus streaks, budget days and first/last-open habits, with a one-click CSV export of the period. |
| **Your day** `/app/day` | An overall report: average phone time out of 24 hours, a split between focus apps / other screen / off screen, average first-open and last-close times, sessions and apps per day, a stacked 24-hour activity chart, plain-language insights, a weekday/hour pattern with consistency and streaks, average daily time per app, category totals, reels, opens and daily/weekly charts. |
| **Activity** `/app/activity` | Today's phone time and focus-app time, the usage table with focus apps tagged, a weekly/monthly most-used app, an "Overall usage" analysis with a hero summary, weekday/hour rhythm, daily log, app-lane timeline, plain-language notes and a "By category" breakdown. Selecting a row opens that app's own deep screen. |
| **Browser** `/app/browser` | Laptop browser time from the extension: active-tab minutes, visits, first/last use, a weekday/hour rhythm, a site table with period change, last-used date and active streak, then per-site deep analysis with daily logs, session lengths and visit timelines. Domains only — never full URLs. |
| **App analysis** `/app/activity/:package` | A full screen for one app: hero daily average with period trend, key numbers, a weekday/hour rhythm grid, active streak, visit gaps, consistency, a 14-day daily log, selected-day app-lane timeline, hourly usage, weekday rhythm, session-length distribution and recent visits, with 7D/30D/90D ranges. |
| **Focus** `/app/focus` | Pomodoro plus 52/17, deep work and sprint modes, a working timer that logs focus sessions and switches on the phone + browser focus lock, plus focus history: total focus, block counts, methods, goal days, streaks, daily chart and recent completed blocks. |
| **Setup** `/app/setup` | The permission and onboarding page: usage access, accessibility, backend URL, what is excluded, and a "Check for data" action. |
| **Settings** `/app/settings` | Account and sign-out, tracking switches for app time, opens, touches and reels, the focus-mode app and website allowlists, editable focus goal and screen budget, configurable late-night window and week start, sync interval, overlay bubble, full JSON data export, and legal links. |
| **Legal** `/privacy`, `/terms`, `/cookies`, `/data-deletion`, `/accessibility`, `/contact` | Public, signed-out pages for the privacy policy, terms of service, cookie policy, data-deletion instructions, accessibility statement and operator contact details. |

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
keeps the Android app, extension, docs and local frontend sources out of the
upload.

**Automatic deploys.** Pushing to `main` now deploys automatically through
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). The workflow
installs the UI dependencies, builds the UI, mirrors it into `backend/dist`,
and runs `fastapi deploy .` with the `FASTAPI_CLOUD_TOKEN` and
`FASTAPI_CLOUD_APP_ID` repository secrets. It stamps the commit SHA into
`backend/app/build_info.py`, then waits until `/api/health` reports that commit
and the new UI asset is live. You can also start it manually from the
**Actions** tab. To recreate the secrets or workflow on another machine:

```bash
backend/.venv/bin/fastapi cloud setup-ci --branch main
```

The public demo is at `/demo` and does not require sign-in.

### Database

Set `DATABASE_URL` in `.env` to a PostgreSQL connection string, for example a
Neon pooled URL:

```bash
DATABASE_URL="postgresql://user:password@host/db?sslmode=require&channel_binding=require"
```

The backend uses `psycopg2`, creates the tables on startup, and checks the
connection at `/api/ready`. If `DATABASE_URL` is unset, the backend falls back
to `sqlite:////data/liveit.db` in the Docker volume.

`docker compose down -v` removes the local volume but **does not delete a
PostgreSQL/Neon database**. Delete rows or the database in the provider console
if you need to reset that database. The local volume still holds the audit log.

The database starts **empty** — no sample rows are seeded. Home, Insights, Your
day, Activity and Browser render their interface with zero values and a setup
banner until real usage arrives; `/app/setup` walks through the phone-side
permissions.

### Data ownership

Liveit uses one database with per-user isolation. Every data table carries a
`user_id`; reads are automatically filtered to the signed-in account. Each phone
or browser gets its own **device token**, bound to a random device identifier on
first use. A token used from a different device is revoked immediately and all
browser sessions are signed out; the owner re-authenticates with Google and
creates new device tokens. A token can only write to the account that owns it.
Each tracker source also writes to its own tables, so a sync from one source
never clears another source:

| Data | Table | Written by |
| --- | --- | --- |
| Phone daily aggregate | `daily_stats` | Android ingest, focus-session logging, focus allowlist recompute |
| Phone app totals | `app_usage` | Android ingest only |
| Phone app sessions | `app_sessions` | Android ingest only |
| Phone hourly buckets | `hourly_stats` | Android ingest only |
| Browser site totals | `browser_usage` | Browser extension ingest only |
| Browser site sessions | `browser_sessions` | Browser extension ingest only |
| Focus timer blocks | `focus_sessions` | Focus timer / focus-session API |
| Goals and intentions | `goals`, `day_plans` | Dashboard |
| Preferences and exemptions | `profile` | Settings |

Phone ingest replaces only the day's phone rows. Browser ingest replaces only
that day's rows for the sending browser. Focus blocks append to their own table.
`daily_stats` is the derived phone aggregate; browser time is never mixed into
it. Run `make check-storage` to execute the isolation test.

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

## Android app

The Android app has four screens: **Today** (screen time, opens, taps, reels and top apps), **Apps** (every app used today, filterable), **Focus** (a 25/52/90-minute phone timer with an allowlist) and **Settings** (backend URL, permissions, tracking, bubble and privacy).

Open `android/` in Android Studio (Ladybug or newer) and let Gradle sync, or build from the terminal:

```bash
cd android
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

On the phone:

1. Set **Backend URL** in the app:
   - Emulator → `http://10.0.2.2:8180`
   - Physical phone → `http://<your-computer-LAN-IP>:8180` (same Wi-Fi)
   - Hosted → `https://liveit.fastapicloud.dev`
2. In Settings → Device connection create a token named **Android phone**, then
   paste it into the app. The token binds to this phone on first use and only
   allows writes to your own data.
3. Grant **Usage access** — foreground time per app and app opens.
4. Grant **Accessibility** — touch interactions, app switches and reel scroll events. Liveit sets `canRetrieveWindowContent=false`; it never reads screen content.
5. Grant **Display over apps** — optional floating focus bubble.
6. Allow **Notifications** — keeps the foreground tracker visible.
7. Tap **Start tracking**, then **Sync now** once.

The tracker syncs every five minutes from its foreground service, with a 15-minute WorkManager fallback. Data is posted with `X-Liveit-Token: <device token>` and `X-Liveit-Device: <install id>` to `POST /api/ingest/usage`:

```json
{
  "day": "2026-11-26",
  "screen_minutes": 354,
  "apps": [
    {
      "package": "com.notion.id",
      "app_name": "Notion",
      "category": "Productivity",
      "minutes": 44,
      "opens": 12,
      "touches": 320,
      "reels": 0
    }
  ],
  "hourly": [
    { "hour": 9, "focus_minutes": 38, "screen_minutes": 42 }
  ],
  "sessions": [
    {
      "package": "com.instagram.android",
      "app_name": "Instagram",
      "start": "2026-11-26T10:00:00",
      "end": "2026-11-26T10:12:00",
      "minutes": 12
    }
  ]
}
```

Notes:

- **Touches** are accessibility touch interactions, not raw hardware touch points.
- **Reels** are estimated from scroll events in known short-video packages (Instagram, YouTube, TikTok, Snapchat, Facebook).
- **Sessions** are open→close intervals derived from `ACTIVITY_RESUMED` / `ACTIVITY_PAUSED` (and screen-off/keyguard events). They power the per-app frequency, last-closed, average-session and duration charts.
- **Focus apps count as focus, not other screen time.** Any package checked in Settings → Focus mode has its foreground minutes subtracted from “other screen” and added to focus. If no apps are checked, productive categories are used as the fallback. Changing the allowlist reclassifies recorded days.
- **Focus mode** — the Android **Focus** tab runs a phone-side timer with its own allowlist. A running phone timer takes precedence; otherwise the phone polls the web timer's lock from the backend every 15 seconds. Any app that is not on the active allowlist is sent back to the home screen. Essentials stay available on purpose (home screen, phone/dialer, keyboard, notifications, permission prompts and Settings) so the phone stays usable and the lock can always be turned off. This is accessibility-based blocking, not a device-owner kiosk: disabling the service in Android Settings always stops it.
- **Private apps are excluded**: camera, voice recorder, phone/dialer, contacts and Settings are never counted. Liveit requests no camera or microphone permission and reads no screen content.
- **Websites** on the phone are recorded as browser-app time (Chrome), not per URL. On the laptop, the optional extension records **hostnames only** (for example `github.com`), never full URLs, paths or queries.
- The **tracking switches in Settings** are read by the Android app on each sync; turning one off zeroes that field (or stops the app list entirely for “app time”).
- Android may kill background work aggressively. Exempt Liveit from battery optimisation if syncs look stale.
- Cleartext HTTP is enabled for local development. Use HTTPS before exposing anything beyond your LAN.

## Browser extension

The `extension/` folder is a Manifest V3 extension for Chrome and Edge. It tracks the active browser tab by hostname and posts a cumulative daily aggregate to `POST /api/ingest/browser`. The dashboard reads it at `GET /api/browser` and shows it on `/app/browser`.

Install:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the `extension/` folder.
4. In Liveit → Settings → Device connection create a token named **Browser extension**, then paste it into the extension Settings.
5. Keep it enabled. It syncs every minute and also syncs immediately when the dashboard loads or the popup asks.

It stores hostnames, minutes, visit count and session start/end times. It does not read page content, full URLs, paths, queries or form data. A browser extension cannot see native desktop apps; those require a desktop agent with operating-system permissions.

While a Liveit focus lock is active, the extension checks the public `/api/focus/lock` state and replaces any non-exempt top-level site with a full-page focus screen. Exempt websites are managed from **Settings → Focus mode → Allowed websites**; a domain also covers its subdomains. The dashboard itself is always allowed. Ending the focus timer releases blocked tabs back to their site.

![Browser extension options](docs/screenshots/extension-options.png)

Phone app usage and laptop browser usage live in separate tables, so a browser sync never overwrites Android data. See [`extension/README.md`](extension/README.md) for permissions and development details.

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
| `GET` | `/api/report?days=7..365` | Overall daily report: 24-hour focus/other averages, first-open and last-close times, sessions and apps per day, per-app daily time, category totals, reels, opens, weekday rhythm and the shared pattern block |
| `GET` | `/api/patterns?days=7..365` | Overall weekday/hour grid, weekday vs weekend averages, consistency, peak/quiet hours, streaks, visit gaps, late-window totals and budget/goal days |
| `GET` | `/api/day/{YYYY-MM-DD}` | One day's phone/focus split, apps, categories, hourly activity and recent sessions |
| `GET` | `/api/focus/lock` | Current focus lock + app and website exemptions (device-readable) |
| `PUT` | `/api/focus/lock` | Start or stop the phone + browser focus lock |
| `GET` | `/api/focus/stats?days=7..365` | Focus history: total blocks and minutes, methods, goal days, streaks, daily/hourly/weekday series and recent blocks |
| `GET` | `/api/goals?day=YYYY-MM-DD` | Goals, intention and progress |
| `POST` | `/api/goals` | Create a goal |
| `PATCH` | `/api/goals/{id}` | Toggle / edit a goal |
| `DELETE` | `/api/goals/{id}` | Remove a goal |
| `PUT` | `/api/intention` | Set the day's intention |
| `POST` | `/api/focus-sessions` | Log a focus session from the Focus timer |
| `POST` | `/api/goals/carry-over` | Copy unfinished goals from the most recent planned day (last 7 days) into today |
| `GET` | `/api/analytics?days=7..365` | Daily series, apps, weekdays, hours, takeaways |
| `GET` | `/api/insights?days=7..90` | Period-over-period comparison: score, phone/focus/reels/opens/late-night movement, app and category movers, daily trend, late-night hours and habit streaks |
| `POST` | `/api/ingest/usage` | Android daily aggregate (requires bound device token) |
| `POST` | `/api/ingest/browser` | Browser extension daily aggregate (requires bound device token, hostnames only) |
| `GET` | `/api/devices` | List this account's device tokens and last-seen times |
| `POST` | `/api/devices` | Create a one-time device token for a phone or browser |
| `POST` | `/api/devices/{id}/revoke` | Revoke one device token |
| `POST` | `/api/devices/revoke-all` | Revoke every device token for the account |
| `GET` | `/api/browser?days=1..366` | Browser analysis: sites, categories, timeline, hourly/weekday charts, per-site change/last-used/streak, and weekday/hour rhythm |
| `GET` | `/api/export?days=1..3650` | Private JSON export of daily stats, app/site rows, sessions, focus blocks, goals, plans and preferences |
| `GET/PATCH` | `/api/profile` | Targets, rhythm window, week start, tracking switches, device sync, focus allowlist (GET is device-readable) |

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
│       ├── seed.py          # default intention only (no seeded data)
│       ├── scoring.py       # focus score, heat levels, streaks
│       └── routers/         # auth, activity, insights, patterns, apps, browser, analytics, day, export, goals, focus, ingest, profile, report
├── frontend/
│   └── src/
│       ├── auth.tsx         # session context, /api/auth/me
│       ├── legal.ts         # operator, contact and jurisdiction details
│       ├── components/      # heatmap, sidebar, daily plan, balance, command palette, legal layout…
│       ├── pages/           # Landing, Demo, Home, Insights, Day, Activity, Browser, AppDetail, Focus, Setup, Settings, Legal
│       ├── styles.css       # the warm ink matte design system
│       └── types.ts
├── android/
│   └── app/src/main/java/com/liveit/app/
│       ├── MainActivity.kt  # tab shell, permissions, sync controls
│       ├── data/            # prefs + UsageStatsManager → JSON
│       ├── ui/              # Today, Apps, Focus, Settings
│       ├── service/         # tracker, accessibility counter, focus guard, overlay bubble
│       └── worker/          # WorkManager sync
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
- **An editorial type pairing.** Newsreader carries the display and brand voice, IBM Plex Sans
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
  `X-Permitted-Cross-Domain-Policies`; HSTS on by default in production).
- **CSRF guard** rejects cross-site unsafe requests that carry a session cookie. Device clients
  use a bearer token instead and are exempt.
- **Hashed credentials.** Session tokens and device tokens are stored as SHA-256 hashes, never as
  reusable plaintext. A new device token is shown once. Each token is bound to the first device
  that uses it; a token used from another device revokes every device token and browser session
  for that account immediately.
- **Request ids** accepted from `X-Request-ID` or generated, echoed in responses and audit logs.
- **In-memory rate limiting** (600 requests/minute generally, 120/minute for auth, ingest and token
  rotation) with `X-RateLimit-*` headers and a `429` JSON response. Health, readiness and assets are
  excluded.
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
| `TRUSTED_HOSTS` | empty | Comma-separated host allowlist; empty disables the check |
| `SECURITY_HEADERS` | `true` | Add hardening headers |
| `HSTS_ENABLED` | `true` in prod | Send HSTS; enable only behind HTTPS |
| `RATE_LIMIT_ENABLED` | `true` | Enable the in-process limiter |
| `RATE_LIMIT_PER_MINUTE` | `600` | Requests per client IP per window |
| `RATE_LIMIT_SENSITIVE_PER_MINUTE` | `120` | Auth, ingest and token-rotation limit |
| `AUDIT_LOG_ENABLED` | `true` | Write audit events |
| `AUDIT_LOG_PATH` | `/data/audit.jsonl` | Docker path on the data volume |

The limiter is per process. Liveit runs one Uvicorn worker, so this is a real global limit; if you
scale to multiple workers, use a shared limiter or set `RATE_LIMIT_ENABLED=false`.

## Data and privacy

- **Public legal pages.** `/privacy`, `/terms`, `/cookies`, `/data-deletion`,
  `/accessibility` and `/contact` are available without signing in. The landing footer and
  Settings link to them.
- **Cookies only for sign-in.** `liveit_session` keeps the session; `liveit_oauth_state` protects
  the Google redirect. Both are HttpOnly and SameSite=Lax. There are no analytics, advertising or
  cross-site tracking cookies. Interface preferences use local storage only:
  `liveit.sidebar.collapsed`, `liveit.sidebar.explore`, `liveit.home.simple`, `liveit.recent-pages`
  and `liveit.cookies.ack`.
- **Google sign-in gates the web app.** Sessions are HttpOnly cookies; CORS is limited to the
  configured frontend origins. Set `SESSION_COOKIE_SECURE=true` before exposing a real deployment
  over HTTPS.
- **Per-user isolation.** Every tracked row belongs to the account that wrote it. The
  dashboard filters reads by session, and ingest requires a per-user device token, so a
  modified extension cannot read or overwrite another account's usage.
- **No sample rows.** Each account begins empty by design. Home and Activity show a setup prompt
  until real usage arrives; `/app/setup` explains the phone-side permissions and device token.
- The Android and browser ingest endpoints require the account's device token
  (`X-Liveit-Token` or `Authorization: Bearer`) plus the random install id
  (`X-Liveit-Device`). A token is bound to the first install that uses it. Revoke a lost
  device in Settings, or revoke all devices at once; revoked tokens stop syncing instantly.
- Phone browser time is recorded as browser-app time; the optional extension records laptop
  hostnames only. Neither reads full URLs or page content.
- Android data and browser data are separate records. The Android tracker replaces the phone’s
  daily app list; the extension replaces the laptop’s daily site list. Delete the PostgreSQL rows
  or the SQLite volume to start from empty again.

## Legal before publishing

The legal pages are structured templates for this exact app, not legal advice. Before publishing
a public instance:

1. Open `frontend/src/legal.ts` and replace the operator name, contact addresses, jurisdiction and
   minimum age with your real details.
2. Check the cookie and local-storage tables against what your deployment actually sets. The
   cookie defaults are `liveit_session` (30 days) and `liveit_oauth_state` (10 minutes). Local
   preferences are `liveit.sidebar.collapsed`, `liveit.sidebar.explore`, `liveit.home.simple`,
   `liveit.recent-pages` and `liveit.cookies.ack`.
3. If you add analytics, embeds, payments or a cloud database, update the privacy and cookie pages
   and, where required, add consent controls.
4. Have a qualified lawyer review the pages for your jurisdiction. Consumer rights and mandatory
   privacy law cannot be contracted away.
5. Keep HTTPS enabled (`SESSION_COOKIE_SECURE=true`) and back up the configured PostgreSQL
   database or the SQLite volume if the instance contains data you need to retain.
6. If you publish the Android app on Google Play, use the public privacy and data-deletion URLs
   from this deployment in the store listing and Data safety form.

## Known limits

- The Android module compiles with `./gradlew assembleDebug`; it still needs a real device or emulator
  for the permission and focus-lock flows.
- Reel counting is heuristic and varies by app version; accessibility events are the only public
  API available without reading screen content.
- Focus blocking is accessibility-based, not a device-owner kiosk. Android Settings and the
  accessibility toggle stay reachable, so a determined person can always disable it. That is the
  intended escape hatch; there is no unbypassable lock.
- PostgreSQL (Neon) or SQLite and a single process are deliberate. Everything is sized for one
  person, not a team.
- The browser extension is loaded unpacked from `extension/`; publishing it to the Chrome Web Store would need a developer account and review. A browser extension only sees browser tabs, not native desktop apps such as Excel or Finder.
- Google OAuth requires a Google Cloud OAuth client and an authorized redirect URI; without it,
  the landing says sign-in is not configured until credentials are added.
- Authentication is per account. Data rows are scoped by `user_id`, and ingest requires a per-user device token; a stolen or modified client can only affect the account whose token it holds.
# Backend-and-frontned
