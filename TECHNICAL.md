# Liveit — Technical Overview

This document explains **how Liveit is built**, **what each part does**, and **how the pieces fit together** in simple language.

---

## 1. What Liveit is

Liveit is a personal digital-wellbeing dashboard. It answers questions like:

- How much time did I spend on my phone today?
- Which apps are taking the most time?
- How much time did I spend in the browser, by website?
- When during the day do I use my phone or laptop most?
- Am I improving week over week?
- How long are my focus sessions?
- Can I block distractions while focusing?

It has four main parts:

1. **Web dashboard** — React app for charts, reports and settings.
2. **Android tracker** — records phone app usage and enforces phone focus mode.
3. **Browser extension** — records laptop browser time and enforces website focus mode.
4. **Backend API** — stores data, runs calculations, handles login and serves the built website.

---

## 2. Technology used

### Web frontend

| Tool | What it is used for |
|---|---|
| **React 18** | Building the user interface |
| **TypeScript 5.7** | Safer JavaScript with types |
| **Vite 6** | Development server and production build |
| **React Router 6** | Page navigation |
| **Recharts 2** | Line, bar, donut and area charts |
| **Framer Motion 11** | Small page and card animations |
| **Lucide React** | Icons |
| **Plain CSS** | The whole design system in `frontend/src/styles.css` |

No CSS framework is used. The design is custom.

### Backend

| Tool | What it is used for |
|---|---|
| **Python 3.12+** | Backend language |
| **FastAPI** | HTTP API and serving the built website |
| **Uvicorn** | ASGI web server |
| **SQLAlchemy 2** | Database models and queries |
| **Pydantic 2** | Request validation and settings |
| **psycopg2** | PostgreSQL driver for Neon/Postgres |
| **SQLite** | Local fallback database |

### Android app

| Tool | What it is used for |
|---|---|
| **Kotlin** | Android language |
| **Jetpack Compose** | Android UI |
| **WorkManager** | Background sync fallback |
| **OkHttp** | HTTP client |
| **UsageStatsManager** | Reading app foreground time |
| **AccessibilityService** | Counting touches/reels and enforcing focus mode |
| **Foreground service** | Continuous tracking while the phone is in use |

- `minSdk 26`
- `targetSdk 35`
- Kotlin `2.0.21`
- Compose BOM `2024.12.01`

### Browser extension

| Tool | What it is used for |
|---|---|
| **Manifest V3** | Chrome/Edge/Firefox extension format |
| **Service worker** | Background tracker and sync loop |
| **Chrome tabs API** | Active tab hostname and focus blocking |
| **Chrome alarms API** | One-minute wake-up and sync timer |
| **Chrome idle API** | Stop counting after 15 minutes without input — reading and watching keep counting |
| **Chrome webNavigation** | Catch blocked navigations earlier |
| **Content script bridge** | Lets the dashboard request a live sync |
| **Extension blocker page** | Full-page focus screen instead of the blocked site |

Extension version: **1.0.0**.

### Deployment

| Tool | What it is used for |
|---|---|
| **Docker** | Single-service local production stack |
| **FastAPI Cloud** | Hosted deployment |
| **`make deploy`** | Build UI, copy assets, deploy |
| **PostgreSQL / Neon** | Production database |
| **SQLite** | Local database |

---

## 3. High-level architecture

```text
┌─────────────────────┐        ┌─────────────────────┐
│  Android phone      │        │  Laptop browser     │
│                     │        │                     │
│  UsageStatsManager  │        │  Liveit extension   │
│  Accessibility      │        │  active-tab timer   │
│  FocusGuard         │        │  focus blocker      │
└─────────┬───────────┘        └─────────┬───────────┘
          │ POST /api/ingest/usage        │ POST /api/ingest/browser
          │ GET  /api/focus/lock          │ GET  /api/focus/lock
          ▼                               ▼
┌──────────────────────────────────────────────────────┐
│                 FastAPI backend                      │
│                                                      │
│  Auth · ingestion · reports · insights · focus lock  │
│  SQLite locally / PostgreSQL in production           │
└──────────────────────────┬───────────────────────────┘
                           │ serves built React app
                           ▼
┌──────────────────────────────────────────────────────┐
│                 React web dashboard                  │
│                                                      │
│  Home · Browser · Extension · Focus · Settings        │
│  Landing · Legal                                      │
└──────────────────────────────────────────────────────┘
```

---

## 4. Project folder structure

```text
Liveit/
├── frontend/
│   ├── public/               # extension zips, screenshots, static files
│   └── src/
│       ├── pages/            # Home, Browser, Extension, Focus, Settings, Landing, Legal
│       ├── components/       # charts, heatmap, pattern grid, layout
│       ├── types.ts          # shared TypeScript types
│       ├── hooks.ts          # API loading hook and cache
│       ├── api.ts            # fetch wrapper
│       └── styles.css        # complete design system
│
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI app, middleware, routers
│   │   ├── models.py         # database tables
│   │   ├── scoring.py        # focus score, heat levels, streaks
│   │   ├── focus_split.py    # focus-app vs other-screen split
│   │   ├── patterns.py       # weekday/hour, consistency, gaps
│   │   └── routers/          # API endpoints
│   ├── tests/                # storage isolation test
│   ├── dist/                 # built frontend served by FastAPI
│   └── pyproject.toml
│
├── android/
│   └── app/src/main/java/com/liveit/app/
│       ├── ui/               # Compose screens
│       ├── data/             # usage reading, API, local prefs
│       ├── service/          # tracker, accessibility, focus guard
│       └── worker/           # WorkManager sync
│
├── extension/
│   ├── manifest.json
│   ├── background.js         # tracking, sync, focus blocking
│   ├── bridge.js             # live-sync bridge for the dashboard
│   ├── blocked.html/.js/.css # full-page focus screen
│   ├── popup.html/.js/.css
│   └── options.html/.js/.css
│
├── docs/screenshots/
├── docker-compose.yml
├── Makefile
├── README.md
├── DESIGN.md
└── TECHNICAL.md
```

---

## 5. How data flows

### Phone usage

1. Android reads foreground app time with `UsageStatsManager` (finest available buckets) and cross-checks it against the RESUMED/PAUSED event stream, keeping the larger of the two per app so a lagging source never under-reports.
2. It also reads opens from usage events.
3. Accessibility events count touches and short-video scrolls.
4. Every sync, the app posts a daily snapshot to:

```text
POST /api/ingest/usage
```

5. The backend replaces the phone rows for that day.
6. Daily totals, focus split, score and streaks are recomputed.

### Browser usage

1. Extension watches the active tab.
2. Only the active tab in the focused browser window counts.
3. It records hostname, minutes, visits, and session start/end.
4. Every minute it posts the day’s aggregate to:

```text
POST /api/ingest/browser
```

5. The ongoing session is included **without closing it**, so the dashboard can show live time.
6. When the dashboard loads or refreshes, the content script asks the extension to sync immediately.

### Focus sessions

1. User starts a timer on the Focus page.
2. Backend receives the lock:

```text
PUT /api/focus/lock
```

3. Completed blocks are sent to:

```text
POST /api/focus-sessions
```

4. Focus blocks are stored separately in `focus_sessions`.

### Focus blocking

- **Phone:** AccessibilityService detects a blocked app and calls `GLOBAL_ACTION_HOME`.
- **Browser:** extension replaces the blocked tab with its own focus page.
- Apps and sites can be exempted in Settings.

---

## 6. Database design

Liveit uses **one workspace database**. Each data source has its own tables.

| Table | Holds | Written by |
|---|---|---|
| `daily_stats` | Daily phone totals, focus, screen time, score | Phone ingest, focus sessions, focus recompute |
| `app_usage` | Per-app daily totals | Phone ingest |
| `app_sessions` | Phone app open/close sessions | Phone ingest |
| `hourly_stats` | Phone usage by hour | Phone ingest |
| `browser_usage` | Per-site daily totals | Browser ingest |
| `browser_sessions` | Browser session start/end | Browser ingest |
| `focus_sessions` | Completed focus timer blocks | Focus API |
| `goals` | Daily goals | Dashboard |
| `day_plans` | Daily intention | Dashboard |
| `profile` | Targets, tracking flags, exemptions, focus lock | Settings / Focus |
| `users` | Google account | OAuth login |
| `auth_sessions` | Login session tokens | OAuth login |

Important rules:

- Phone sync never deletes browser rows.
- Browser sync never deletes phone rows.
- Browser time never gets mixed into phone screen time.
- Focus sessions are their own records.
- `daily_stats` is a derived phone aggregate.
- Focus app/site exemptions are stored in `profile`.

Run this to verify the isolation:

```bash
make check-storage
```

---

## 7. Main website pages

| Page | What it shows |
|---|---|
| **Home** | Today's plan, today's browsing budget, the browse heatmap, summary stats and the per-site donut |
| **Browser** | Browser totals, site table, per-site deep analysis, live sync |
| **Extension** | Extension detection, one-click pairing and manual token fallback |
| **Focus** | Timer, focus lock, daily goal progress, focus history, methods, streaks |
| **Settings** | Goals, budgets, late-night window, week start, focus exemptions, extension connection, export |
| **Landing / Legal** | The public product page and the signed-out legal pages |

---

## 8. Important API endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/auth/google/login` | Start Google login |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/auth/logout` | Sign out |
| `POST` | `/api/ingest/usage` | Android daily phone snapshot |
| `POST` | `/api/ingest/browser` | Browser daily snapshot |
| `GET` | `/api/activity` | Home heatmap and stats |
| `GET` | `/api/analytics` | Series, apps, weekdays, hours |
| `GET` | `/api/report` | Average day report |
| `GET` | `/api/patterns` | Weekday/hour rhythm and consistency |
| `GET` | `/api/insights` | Period comparison and coaching |
| `GET` | `/api/apps` | App overview |
| `GET` | `/api/apps/{package}/analysis` | Deep app analysis |
| `GET` | `/api/browser` | Browser report by site |
| `GET` | `/api/day/{date}` | One day’s full detail |
| `GET` | `/api/focus/lock` | Current focus lock + exemptions |
| `PUT` | `/api/focus/lock` | Start/stop focus lock |
| `GET` | `/api/focus/stats` | Focus history |
| `GET/PATCH` | `/api/profile` | Preferences and exemptions |
| `GET` | `/api/export` | Full JSON export |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/ready` | Database readiness |
| `GET` | `/api/metrics/summary` | Public aggregate-only usage counts |
| `GET` | `/robots.txt` | Crawler rules (public pages allowed, `/app/` blocked) |
| `GET` | `/sitemap.xml` | Canonical URLs for the public pages |

---

## 9. Authentication and security

- Login is through **Google OAuth**.
- A successful login creates a row in `auth_sessions`.
- The browser receives an opaque `liveit_session` cookie.
- API routes check the cookie, except:
  - `/api/auth/*`
  - `/api/health`
  - `/api/ready`
  - `/api/ingest/*`
  - device-readable `/api/profile` and `/api/focus/lock`
- Passwords are never stored.
- Session tokens are random and stored in the database.
- Production cookies are configured with `SESSION_COOKIE_SECURE=true`.
- Rate limiting, security headers, trusted hosts and audit logging are configurable.
- Private Android packages are excluded from tracking.
- Browser tracking stores hostnames only, never full URLs or page content.

---

## 10. How the analytics are calculated

### Focus score

```text
score = 32 + focus_minutes / 3.1
        - max(0, screen_minutes - 220) / 14
        - distractions / 5
```

Then clamped between **4 and 99**.

It rewards deep focus and lightly penalises excess passive screen time and distractions.

### Heatmap levels

Minutes are converted into levels 1–6 based on thresholds. The heatmap uses green intensity for focus depth.

### Streaks

- A focus day is a day that reached **your daily focus goal** (Settings, default 150 minutes) — the same number "Goal days" counts, so the two never disagree.
- Current streak counts backwards from today.
- Longest streak scans the full history.
- Budget streak uses days where phone time is within the screen budget.

### Weekday/hour rhythm

The shared pattern engine builds:

- Minutes per weekday and hour
- Weekday vs weekend averages
- Day-to-day consistency percentage
- Peak and quiet hours
- Active and longest streaks
- Days since last use
- Average gap between sessions
- Late-night minutes and nights
- Budget days and focus-goal days

### Insights

Insights compare the selected period with the period immediately before it:

- Phone time
- Focus time
- Reels
- Opens
- Other screen time
- Late-night use
- App movers
- Category shifts
- Focus/budget streaks

---

## 11. Browser extension tracking details

- Watches only the active tab in the focused browser window.
- Uses hostname only.
- Starts a visit when the active domain changes.
- Closes a visit when:
  - The tab changes
  - The browser loses focus
  - The computer goes idle (no input for 15 minutes)
  - The day changes
- Syncs every minute, and immediately when a visit ends, so the last minutes of a session are never stranded locally.
- The current session is included in sync without being closed.
- Dashboard refresh triggers an immediate sync through `bridge.js`.
- Dashboard host is never tracked as a website.
- Stale sessions are capped at 5 minutes to avoid counting sleep.

### Focus blocking

1. Extension reads `/api/focus/lock`.
2. If active, it checks the current hostname against:
   - Dashboard host (always allowed)
   - `focus_allowed_domains`
   - Subdomains of allowed domains
3. Blocked tabs are changed to `blocked.html`.
4. The blocker page shows the session, countdown and allowed sites.
5. When focus ends or the site becomes exempt, the page returns to the site.

---

## 12. Android tracking details

- Reads app foreground time with `UsageStatsManager` (`INTERVAL_BEST`), merged with time derived from the activity event stream — the larger figure per app wins, so neither source's lag shows up as missing usage.
- Reads opens from usage events.
- Accessibility service counts touches and short-video scrolls.
- Sends a full-day snapshot on each sync.
- Focus guard:
  - Fetches `/api/focus/lock`
  - Polls every 15 seconds
  - Refreshes on window changes, throttled to 5 seconds
  - Sends blocked apps to the home screen
- System essentials stay reachable:
  - Launcher
  - Phone/dialer
  - Keyboard
  - Notifications
  - Settings
  - Permission screens

---

## 13. Running locally

### Build and run with FastAPI serving the UI

```bash
make run
```

This builds the frontend and serves it from FastAPI on port `8180`.

### Frontend development

```bash
cd frontend
npm install
VITE_API_PROXY=http://localhost:8180 npm run dev
```

- Web: `http://localhost:7180`
- API: `http://localhost:8180`

### Docker

```bash
cp .env.example .env
docker compose up --build
```

### FastAPI Cloud deploy

```bash
make deploy
```

What it does:

1. Builds the frontend.
2. Copies `frontend/dist` to `backend/dist`.
3. Runs `fastapi deploy .`.

Pushing to `main` runs CI (`.github/workflows/ci.yml`) first. When it passes,
`.github/workflows/deploy.yml` deploys the exact UI build CI tested, so a red
test run never reaches production. `make deploy` remains the manual/local path.

`.fastapicloudignore` keeps Android, extension source, docs, node_modules and local data out of the upload.

**Live site:** <https://liveit.fastapicloud.dev>

---

## 14. Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL URL or SQLite path |
| `TZ` | Timezone used for “today” |
| `GOOGLE_CLIENT_ID` | Google OAuth client |
| `GOOGLE_CLIENT_SECRET` | Google OAuth secret |
| `OAUTH_REDIRECT_URI` | Google callback URL |
| `FRONTEND_URL` | Public site URL |
| `SESSION_COOKIE_SECURE` | Secure cookie flag |
| `SESSION_DAYS` | Login lifetime |
| `ALLOWED_EMAILS` | Optional email allowlist |
| `CORS_ORIGINS` | Extra allowed origins |
| `APP_ENV` | `dev` or `prod` |
| `LOG_LEVEL`, `LOG_JSON` | Logging |
| `RATE_LIMIT_*` | API rate limiting |
| `AUDIT_LOG_*` | Audit log settings |
| `HSTS_ENABLED`, `SECURITY_HEADERS` | Security headers |

---

## 15. Tests and checks

```bash
# frontend type-check + production build
cd frontend && npm run build

# backend syntax check
cd backend && .venv/bin/python -m compileall -q app

# verify source tables never overwrite each other
make check-storage

# run everything at once: backend suite (smoke, stats reconciliation,
# cross-user isolation/IDOR/rate-limit, storage, plans) + extension tests
make check

# extension syntax
cd extension
node --check background.js
node --check blocked.js
node --check bridge.js
node tests/tracking.test.js
```

---

## 16. Known limits

- Android tracking is **phone-only**.
- The browser extension can see browser tabs only; it cannot see native desktop apps.
- The website alone cannot block other tabs; the extension must be installed and reloaded.
- Browser domain blocking is tab-level, not network-level. It does not use DNS, VPN, a hosts file or a firewall.
- Time is stored in whole minutes, so UI values update at minute resolution.
- Each Google account sees **only its own data**. Every table carries a `user_id`, reads are filtered by session, and ingest requires that account's device token, so multiple accounts never share rows.
- Browser extension focus blocking must be updated from the downloaded ZIP because it runs from the extension, not the website.

---

## 17. Quick summary

Liveit is:

- **React + TypeScript + Vite** for the website
- **FastAPI + SQLAlchemy + SQLite/PostgreSQL** for the backend
- **Kotlin + Compose + Android services** for phone tracking
- **Manifest V3 extension** for laptop browser tracking and site blocking
- **FastAPI Cloud** for hosting
- **Separate tables per data source** so phone, browser, focus and settings never overwrite each other
- **Google OAuth** for access
- **Hostnames only** for browser data, never page content or full URLs
