# liveit.

A single-user dashboard for time, focus and attention. Near-black and gray, with a single
green signal: the focus heatmap.

Liveit is made of two clients that talk to one local backend:

- **React web dashboard** — a Home overview, plus activity, goals, community, settings and device pages.
- **Kotlin Android tracker** — counts screen time, app opens, touch interactions and reels, then syncs to the same FastAPI backend.
- **FastAPI + SQLite** — one user, no auth, no cloud.

![Home](docs/screenshots/home.png)

## What is inside

| Screen | What it does |
| --- | --- |
| **Home** | The overview. A collapsible, full-width LeetCode-style focus heatmap (the only green besides the focus line), a summary strip below it, Focus vs screen time, and Where the time went as a circular dial (with a bar view toggle and a "show all" expansion). |
| **Activity** | The usage deep-dive: year / week heatmap, focus score, peak day, streaks, and per-app time, opens, touches and reels. |
| **Today** | Intention for the day, goals with categories, progress, a 25-minute focus timer that logs sessions, and a screen-time budget. |
| **Community** | A small local circle: share a win, cheer others, and see a focus-hours leaderboard. |
| **Settings** | Profile, daily focus goal and screen budget. |
| **Devices** | Android tracker setup, today's capture and what gets counted. |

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

The first start seeds a deterministic year of demo data so every screen is populated. Delete the volume to reseed.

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

## Android tracker

Open `android/` in Android Studio (Ladybug or newer) and let Gradle sync. There is no Gradle wrapper in this repo; Android Studio will offer to create one.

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
  ]
}
```

Notes:

- **Touches** are accessibility touch interactions, not raw hardware touch points.
- **Reels** are estimated from scroll events in known short-video packages (Instagram, YouTube, TikTok, Snapchat, Facebook).
- Android may kill background work aggressively. Exempt Liveit from battery optimisation if syncs look stale.
- Cleartext HTTP is enabled for local development. Use HTTPS before exposing anything beyond your LAN.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness |
| `GET` | `/api/activity?range=year\|week` | Stats, heatmap, today summary, per-app usage |
| `GET` | `/api/goals?day=YYYY-MM-DD` | Goals, intention and progress |
| `POST` | `/api/goals` | Create a goal |
| `PATCH` | `/api/goals/{id}` | Toggle / edit a goal |
| `DELETE` | `/api/goals/{id}` | Remove a goal |
| `PUT` | `/api/intention` | Set the day's intention |
| `POST` | `/api/focus-sessions` | Log a manual focus session |
| `GET` | `/api/analytics?days=7..365` | Daily series, apps, weekdays, hours, takeaways |
| `GET` | `/api/community` | Feed plus leaderboard |
| `POST` | `/api/community/posts` | Share a win |
| `POST` | `/api/community/posts/{id}/cheer` | Toggle a cheer |
| `POST` | `/api/ingest/usage` | Android daily aggregate |
| `GET/PATCH` | `/api/profile` | Daily focus goal and screen budget |

## Structure

```text
Liveit/
├── backend/
│   └── app/
│       ├── main.py          # FastAPI app + startup seed
│       ├── models.py        # SQLAlchemy models
│       ├── seed.py          # a year of deterministic demo data
│       ├── scoring.py       # focus score, heat levels, streaks
│       └── routers/         # activity, goals, analytics, community, ingest, profile
├── frontend/
│   └── src/
│       ├── components/      # heatmap, dock, segmented, ring, count-up…
│       ├── pages/           # Home, Activity, Today, Community, Settings, Devices
│       ├── styles.css       # the black + green design system
│       └── types.ts
├── android/
│   └── app/src/main/java/com/liveit/app/
│       ├── MainActivity.kt  # setup, permissions, sync controls
│       ├── data/            # prefs + UsageStatsManager → JSON
│       ├── service/         # tracker, accessibility counter, overlay bubble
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

- **Monochrome by default.** Pure black `#050506`, gray text, white headings — like a quiet
  terminal. Green is reserved for the focus heatmap (`#0a2313` → `#30d158`) and the focus line
  in the focus-vs-screen-time chart.
- **Hierarchy before decoration.** Large titles, quiet eyebrows, numbers that carry the page,
  and one primary action per screen.
- **Motion with purpose.** Spring-driven segmented controls and tab pills, staggered card
  entrances, the ring filling, heatmap cells rising row by row, and numbers counting up.
  `prefers-reduced-motion` is honoured through `MotionConfig` and a CSS fallback.
- **Compositor-only and semantic.** Progress fills animate `transform` (never `width`),
  `backdrop-filter` is never animated, and lists use real `ul`/`ol` with `aria-pressed`
  and labelled controls instead of divs-as-buttons.
- **Direct manipulation.** The heatmap answers on hover, goals check in place, the intention is
  edited inline, and the timer runs without a modal.
- **Safe areas and touch targets.** The sidebar respects safe areas and collapses to a bottom
  tab bar below 900px; controls remain keyboard reachable.
- **Charts as data, not ornament.** Focus vs screen time, the app-usage dial and the
  LeetCode-style heatmap share one monochrome system, with the focus line carrying the accent
  and text alternatives for screen readers.

The run-time screenshots are in [`docs/screenshots`](docs/screenshots).

## Demo data and privacy

- Single user, no accounts. Do not expose the API to the public internet as-is; CORS is open and
  there is no auth.
- The seeded community is fictional local content.
- Android data is sent only to the backend URL you configure. SQLite lives in the `liveit_data`
  Docker volume.
- Replacing demo data: connect the Android tracker. It replaces the current day's app list with
  the phone's real UsageStats aggregate. Remove the Docker volume to start from a clean seed.

## Known limits

- The Android module was scaffolded in this environment but not compiled here (no Android SDK).
  Open it once in Android Studio for a Gradle sync.
- Reel counting is heuristic and varies by app version; accessibility events are the only public
  API available without reading screen content.
- SQLite and a single process are deliberate. Everything is sized for one person, not a team.
