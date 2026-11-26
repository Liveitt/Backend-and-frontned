# liveit.

A single-workspace dashboard for time, focus and attention. Neutral graphite, an editorial
serif, and a single green signal: the focus heatmap.

Liveit is made of two clients that talk to one local backend:

- **React web app** — a public landing page with Google sign-in, then the Home overview, Your day report, Activity, Focus and Settings.
- **Kotlin Android app** — Today, Apps, Focus and Settings. It counts screen time, app opens, taps and reels, runs a phone-side focus timer, and syncs to the same FastAPI backend.
- **FastAPI + SQLite + Google OAuth** — one workspace, gated by Google sign-in, no cloud.

![Landing](docs/screenshots/landing.png)

![Home dashboard](docs/screenshots/home.png)

![Your day report](docs/screenshots/your-day.png)

![Day report from a heatmap cell](docs/screenshots/day-detail.png)

![Privacy policy](docs/screenshots/privacy.png)

## What is inside

| Screen | What it does |
| --- | --- |
| **Landing** | A short, plain-language page: what Liveit is, how to set it up, how focus mode behaves, where data is stored, and a few short questions. Google sign-in sits in the opening. |
| **Home** `/app` | A 4-month block heatmap by default (current month plus the previous three), with a `>` control that expands it to the full year. A summary strip, Where the time went as a circular dial with a bar view and “show all”, and a clickable day report. Click any heatmap day for that day's full breakdown. |
| **Your day** `/app/day` | An overall report: average phone time out of 24 hours, a split between focus apps / other screen / off screen, the 24-hour activity profile, plain-language insights, average daily time per app, category totals (social, productivity, entertainment and more), reels per day, opens per day, and daily/weekly charts. |
| **Activity** `/app/activity` | Today's phone time and focus-app time, the usage table (time, opens, clicks, reels, last closed, average session) with focus apps tagged, a weekly/monthly most-used app, an "Overall usage" analysis, and a "By category" breakdown. Selecting a row opens that app's own screen. |
| **App analysis** `/app/activity/:package` | A full screen for one app: usage over time, open frequency, hourly usage, weekday rhythm, session-length distribution and recent open→close sessions, with 7D/30D/90D ranges. |
| **Focus** `/app/focus` | Pomodoro plus 52/17, deep work and sprint modes, with a working timer that logs focus sessions and switches on the phone-side focus lock. |
| **Setup** `/app/setup` | The permission and onboarding page: usage access, accessibility, backend URL, what is excluded, and a "Check for data" action. |
| **Settings** `/app/settings` | Account and sign-out, tracking switches for app time, opens, touches and reels, the focus-mode app allowlist, and links to the legal pages. |
| **Legal** `/privacy`, `/terms`, `/cookies`, `/data-deletion`, `/accessibility`, `/contact` | Public, signed-out pages for the privacy policy, terms of service, cookie policy, data-deletion instructions, accessibility statement and operator contact details. |

## Run it with Docker

```bash
cp .env.example .env      # optional, but set your timezone here
docker compose up --build
```

Open:

- Web: <http://localhost:5173>
- API docs: <http://localhost:8010/docs>
- Health: <http://localhost:8010/api/health>

The API is published on **8010** by default because `8000` is commonly taken. Change `API_PORT` in `.env` if you need another port; the frontend proxy stays internal.

```bash
docker compose down       # stop
docker compose down -v    # stop and delete the local database
```

The database starts **empty** — no sample rows are seeded. Home and Activity show a
setup prompt until the Android tracker syncs real usage; `/app/setup` walks through
the phone-side permissions. Deleting the volume resets everything to empty.

### Sign in

Open <http://localhost:5173> for the landing page. The dashboard lives at `/app`.

Google sign-in requires OAuth credentials. Without them, the landing explains that sign-in is not configured; there is no alternate sign-in. To enable sign-in:

1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type **Web application**.
2. Add this **Authorized redirect URI**: `http://localhost:5173/api/auth/google/callback`.
3. Put the client id and secret in `.env`:

   ```bash
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   OAUTH_REDIRECT_URI=http://localhost:5173/api/auth/google/callback
   FRONTEND_URL=http://localhost:5173
   ```

4. Recreate the stack: `docker compose up -d --build`.
5. For production set `SESSION_COOKIE_SECURE=true` behind HTTPS.

Sessions are HttpOnly cookies (30 days by default). Google sign-in creates an account on first use. Auth currently gates a **single workspace**; per-user data isolation is not implemented yet. The Android ingest endpoint remains local and unauthenticated so the phone can sync.

### Local development without Docker

```bash
# backend
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8010

# frontend (second terminal)
cd frontend
npm install
VITE_API_PROXY=http://localhost:8010 npm run dev
```

## Android app

The Kotlin companion app has four screens:

| Screen | What it does |
| --- | --- |
| **Today** | Today's screen time, opens, taps, reels, top apps, tracker status and a sync button. |
| **Apps** | Every app used today, filterable by group, with minutes, opens, taps and reels. |
| **Focus** | A phone-side focus timer with 25/52/90-minute presets and its own allowlist. Other apps are sent home while it runs. |
| **Settings** | Backend URL with a connection test, permissions, tracking, the floating bubble and the privacy note. |

The Today and Apps screens read the phone's own `UsageStatsManager`, so they work without a web sign-in. Syncing to the backend is separate and stays local to your URL.

Build it with the included wrapper:

```bash
cd android
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

Or open `android/` in Android Studio (Ladybug or newer).

On the phone:

1. Set **Backend URL** in the app:
   - Emulator → `http://10.0.2.2:8010`
   - Physical phone → `http://<your-computer-LAN-IP>:8010` (same Wi-Fi)
2. Grant **Usage access** — foreground time per app and app opens.
3. Grant **Accessibility** — touch interactions, app switches and reel scroll events. Liveit sets `canRetrieveWindowContent=false`; it never reads screen content.
4. Grant **Display over apps** — optional floating focus bubble.
5. Allow **Notifications** — keeps the foreground tracker visible.
6. Tap **Start tracking**, then **Sync now** once.

The tracker syncs every five minutes from its foreground service, with a 15-minute WorkManager fallback. Data is posted to `POST /api/ingest/usage`:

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

- **Today and Apps** are the phone's own view of the day, including apps that have not synced yet. The dashboard fills in after a sync.
- **Touches** are accessibility touch interactions, not raw hardware touch points.
- **Reels** are estimated from scroll events in known short-video packages (Instagram, YouTube, TikTok, Snapchat, Facebook).
- **Sessions** are open→close intervals derived from `ACTIVITY_RESUMED` / `ACTIVITY_PAUSED` (and screen-off/keyguard events). They power the per-app frequency, last-closed, average-session and duration charts.
- **Focus apps count as focus, not other screen time.** Any package checked in Settings → Focus mode has its foreground minutes subtracted from “other screen” and added to focus. If no apps are checked, productive categories are used as the fallback. Changing the allowlist reclassifies recorded days.
- **Focus mode** — the phone's **Focus** tab starts a local lock with its own allowlist. Starting a timer on the web writes a lock to the backend instead; the phone polls that lock every 15 seconds. Both routes send any app that is not allowed back to the home screen, and a running phone timer takes precedence over the web lock. Essentials stay available on purpose (home screen, phone/dialer, keyboard, notifications, permission prompts and Settings) so the phone stays usable and the lock can always be turned off. This is accessibility-based blocking, not a device-owner kiosk: disabling the service in Android Settings always stops it.
- **Private apps are excluded**: camera, voice recorder, phone/dialer, contacts and Settings are never counted. Liveit requests no camera or microphone permission and reads no screen content.
- **Websites** are recorded as browser-app time (Chrome), not per URL; reading URLs would require content access that Liveit avoids.
- The **tracking switches in Settings** are read by the Android app on each sync; turning one off zeroes that field (or stops the app list entirely for “app time”).
- Android may kill background work aggressively. Exempt Liveit from battery optimisation if syncs look stale.
- Cleartext HTTP is enabled for local development. Use HTTPS before exposing anything beyond your LAN.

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
| `GET` | `/api/activity?range=four\|year\|month\|week` | Stats, 4-month/year/month/week block heatmap, today summary, per-app usage |
| `GET` | `/api/apps?days=1..365` | Today's usage rows, range aggregation and weekly/monthly most-used app |
| `GET` | `/api/usage/analysis?days=1..365` | Overall analysis across every app (same shape as the per-app endpoint) |
| `GET` | `/api/apps/{package}/analysis?days=1..365` | Daily, hourly, weekday, session-length charts and recent sessions |
| `GET` | `/api/report?days=7..365` | Overall daily report: 24-hour averages, focus/other-screen split, per-app daily time, category totals, reels, opens and weekday rhythm |
| `GET` | `/api/day/{YYYY-MM-DD}` | One day's phone/focus split, apps, categories, hourly activity and recent sessions |
| `GET` | `/api/focus/lock` | Current focus lock + allowlist (device-readable) |
| `PUT` | `/api/focus/lock` | Start or stop the phone-side focus lock |
| `GET` | `/api/goals?day=YYYY-MM-DD` | Goals, intention and progress |
| `POST` | `/api/goals` | Create a goal |
| `PATCH` | `/api/goals/{id}` | Toggle / edit a goal |
| `DELETE` | `/api/goals/{id}` | Remove a goal |
| `PUT` | `/api/intention` | Set the day's intention |
| `POST` | `/api/focus-sessions` | Log a focus session from the Focus timer |
| `GET` | `/api/analytics?days=7..365` | Daily series, apps, weekdays, hours, takeaways |
| `POST` | `/api/ingest/usage` | Android daily aggregate |
| `GET/PATCH` | `/api/profile` | Targets, tracking switches, focus allowlist (GET is device-readable) |

## Structure

```text
Liveit/
├── backend/
│   └── app/
│       ├── main.py          # FastAPI app, auth middleware, routers
│       ├── core/            # settings, logging, middleware, audit, health
│       ├── models.py        # SQLAlchemy models
│       ├── focus_split.py   # focus-app vs other-screen classification
│       ├── seed.py          # default intention only (no seeded data)
│       ├── scoring.py       # focus score, heat levels, streaks
│       └── routers/         # auth, activity, apps, analytics, day, goals, focus, ingest, profile, report
├── frontend/
│   └── src/
│       ├── auth.tsx         # session context, /api/auth/me
│       ├── legal.ts         # operator, contact and jurisdiction details
│       ├── components/      # heatmap, sidebar, legal layout, cookie notice…
│       ├── pages/           # Landing, Home, Day, Activity, AppDetail, Focus, Setup, Settings, Legal
│       ├── styles.css       # the neutral matte design system
│       └── types.ts
├── android/
│   ├── gradlew              # wrapper for SDK 35 / JDK 17 builds
│   └── app/src/main/java/com/liveit/app/
│       ├── MainActivity.kt  # app shell and four-tab navigation
│       ├── ui/              # Today, Apps, Focus, Settings, shared components
│       ├── data/            # prefs, UsageStatsManager, API client
│       ├── service/         # tracker, accessibility, focus guard, overlay bubble
│       └── worker/          # WorkManager sync
├── docker-compose.yml
└── docs/screenshots/
```

## Design

The UI follows the Apple HIG references collected in the referenced
[`dickwu/apple-design-skill`](https://github.com/dickwu/apple-design-skill) (cloned locally to
`.design-rules/`, not part of the running app), plus the design-engineering constraints from
[`ibelick/ui-skills`](https://github.com/ibelick/ui-skills) — baseline UI, motion performance
and accessibility. The full token system and do/don't rules are in [`DESIGN.md`](DESIGN.md). The principles applied:

- **Neutral monochrome.** Graphite `#1b1b1b`, surfaces `#222222` / `#2a2a2a`,
  cool-gray text and an editorial serif for page titles. Green is reserved for the focus
  heatmap (`#0a2313` → `#30d158`) and one small rule on the landing.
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
- **A sidebar that gets out of the way.** The footer toggle collapses the 248px rail to a
  76px icon rail, remembers the choice in local storage, and keeps every item keyboard reachable
  with an accessible label.
- **Charts as data, not ornament.** The heatmap aggregates by month or day and is the only green
  signal; the Your day report and Activity charts stay monochrome and carry text alternatives
  for screen readers.

The run-time screenshots are in [`docs/screenshots`](docs/screenshots).

## Runtime core

`backend/app/core` is a small, dependency-free infrastructure layer adapted for Liveit:

- **Structured logging** with request ids, timing and one access line per request.
- **Security headers** on every response (`X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-*`; HSTS optional).
- **Request ids** accepted from `X-Request-ID` or generated, echoed in responses and audit logs.
- **In-memory rate limiting** (600 requests/minute by default) with `X-RateLimit-*` headers and a
  `429` JSON response. Health, readiness, docs and assets are excluded.
- **Readiness** at `GET /api/ready` and `/ready`: checks the SQLite database and reports the API
  version/uptime. `GET /api/health` remains the liveness endpoint for Docker.
- **Structured errors** with both `detail` (existing clients) and `error.code/message/request_id`.
- **Audit log** at `AUDIT_LOG_PATH` (default `/data/audit.jsonl` in Docker): sign-in, sign-out,
  focus-lock changes and focus allowlist changes. Tokens and request bodies are never logged.
- **Optional compression and trusted-host checks** via environment settings.

The adapted core deliberately keeps Liveit's **Google OAuth + SQLite** architecture. It does not
bring in the original project's JWT/MFA/Turso/Redis stack. The copied `backend/core` folder was only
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
| `HSTS_ENABLED` | `false` | Send HSTS; enable only behind HTTPS |
| `RATE_LIMIT_ENABLED` | `true` | Enable the in-process limiter |
| `RATE_LIMIT_PER_MINUTE` | `600` | Requests per client IP per window |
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
  cross-site tracking cookies. The cookie notice stores its dismissal in local storage.
- **Google sign-in gates the web app.** Sessions are HttpOnly cookies; CORS is limited to the
  configured frontend origins. Set `SESSION_COOKIE_SECURE=true` before exposing a real deployment
  over HTTPS.
- **One shared workspace.** Accounts can sign in, but data is not yet scoped per user;
  every account sees the same workspace. Per-user isolation is the next data-layer step.
- **No sample rows.** The workspace begins empty by design. Home and Activity show a setup prompt
  until real usage arrives; `/app/setup` explains the phone-side permissions.
- The Android ingest endpoint is intentionally unauthenticated so the phone can sync locally.
  Keep the API on your own network.
- Android data is sent only to the backend URL you configure. SQLite lives in the `liveit_data`
  Docker volume.
- **Websites are browser-app time.** Liveit records Chrome (or another browser) as an app; it does
  not read URLs. Per-site detail would need a browser extension you install explicitly.
- Replacing data: the Android tracker replaces the current day's app list with the phone's real
  UsageStats aggregate. Remove the Docker volume to start from empty again.

## Legal before publishing

The legal pages are structured templates for this exact app, not legal advice. Before publishing
a public instance:

1. Open `frontend/src/legal.ts` and replace the operator name, contact addresses, jurisdiction and
   minimum age with your real details.
2. Check the cookie table against the cookies your deployment actually sets. The defaults are
   `liveit_session` (30 days) and `liveit_oauth_state` (10 minutes).
3. If you add analytics, embeds, payments or a cloud database, update the privacy and cookie pages
   and, where required, add consent controls.
4. Have a qualified lawyer review the pages for your jurisdiction. Consumer rights and mandatory
   privacy law cannot be contracted away.
5. Keep HTTPS enabled (`SESSION_COOKIE_SECURE=true`) and back up the SQLite volume if the instance
   contains data you need to retain.
6. If you publish the Android app on Google Play, use the public privacy and data-deletion URLs
   from this deployment in the store listing and Data safety form.

## Known limits

- The Android module compiles in this environment with `./gradlew assembleDebug` (SDK 35, JDK 17).
  A physical device is still needed to exercise usage access, accessibility blocking, the bubble
  and background battery behaviour.
- Reel counting is heuristic and varies by app version; accessibility events are the only public
  API available without reading screen content.
- Focus blocking is accessibility-based, not a device-owner kiosk. Android Settings and the
  accessibility toggle stay reachable, so a determined person can always disable it. That is the
  intended escape hatch; there is no unbypassable lock.
- SQLite and a single process are deliberate. Everything is sized for one person, not a team.
- Google OAuth requires a Google Cloud OAuth client and an authorized redirect URI; without it,
  the landing says sign-in is not configured until credentials are added.
- Authentication is a workspace gate, not multi-tenant scoping yet.
