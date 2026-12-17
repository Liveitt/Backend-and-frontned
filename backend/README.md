# Liveit backend — structure, payloads and runtime

This is the map of the FastAPI backend: what each module does, how a request
travels through the server, every API payload, the database tables, and what
replaces the pieces people normally reach for Redis for.

The browser extension and web dashboard are the only clients in this release.
The Android app is **not shipped**; the phone ingest endpoint and app tables
remain reserved for it.

---

## 1. High-level architecture

```text
                         ┌──────────────────────────────┐
                         │  Google OAuth                │
                         │  accounts.google.com         │
                         └──────────────┬───────────────┘
                                        │ code + state
                                        ▼
┌──────────────────────┐      ┌──────────────────────────────┐
│  Browser extension   │      │  FastAPI app (Uvicorn)       │
│  extension/          │      │                              │
│  tabs + alarms       │─────▶│  middleware → routers → ORM  │
│  focus blocker       │ POST │                              │
└──────────────────────┘      │  in-process:                 │
                              │   • rate limiter             │
┌──────────────────────┐      │   • session cache            │
│  React dashboard     │─────▶│   • read cache / metrics     │
│  frontend/           │ cookie│   • audit logger             │
│  pages + focus timer │      │   • SMTP feedback mailer     │
└──────────────────────┘      └──────────┬───────────────────┘
                                         │ SQLAlchemy
                                         ▼
                              ┌──────────────────────────────┐
                              │ PostgreSQL / Neon            │
                              │ or SQLite locally            │
                              └──────────────────────────────┘

Production edge: Cloudflare → FastAPI Cloud → this container.
Container runs as the unprivileged `liveit` user.
```

### There is no Redis

Nothing in the current deployment needs Redis. The replacements are deliberate:

| Usually Redis | Liveit today | Where |
|---|---|---|
| Shared rate-limit counters | In-process sliding-window dict | `app/core/middleware.py` |
| Session validation cache | 5-second in-process dict | `app/scope.py` |
| API read cache | 30-second in-process dict, keyed by user/date/path/query | `app/main.py` |
| Metrics cache | 60-second in-process dict | `app/routers/metrics.py` |
| Audit stream | Append-only JSONL file + structured logs | `app/core/audit.py` |
| Queue / worker | FastAPI `BackgroundTasks` for email only | `app/routers/feedback.py` |
| Pub/sub | None | — |

This is correct for **one Uvicorn worker**. If you ever run multiple workers or
replicas, move rate limits and caches to Redis (or another shared store),
otherwise each process has its own counters.

---

## 2. Detailed request → response map

### 2.1 One picture: payload in, query out

```text
                           CLIENT REQUEST
┌──────────────────────────────────────────────────────────────────────────────┐
│ React dashboard                            Browser extension                 │
│                                            │                                 │
│ Headers:                                   │ Headers:                        │
│   Cookie: liveit_session=…                 │   X-Liveit-Token: lv1_…         │
│   X-Liveit-Date: 2026-12-15                │   X-Liveit-Device: install-id   │
│                                            │                                 │
│ Request:                                   │ Request:                        │
│   GET /api/browser?days=30                 │   POST /api/ingest/browser      │
│   Query: days=30, domain?                  │   Query: none                   │
│   Body: none                               │   Body:                         │
│                                            │   {                             │
│                                            │     "day": "2026-12-15",        │
│                                            │     "browser": "Firefox",       │
│                                            │     "sites": [ … ],             │
│                                            │     "sessions": [ … ]           │
│                                            │   }                             │
└───────────────────────────┬────────────────┴───────────────────┬─────────────┘
                            │ HTTPS                              │
                            └────────────────┬───────────────────┘
                                             ▼
                                ┌─────────────────────────┐
                                │ Cloudflare edge         │
                                │ TLS · WAF · DDoS · CDN  │
                                └────────────┬────────────┘
                                             ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ Uvicorn → FastAPI                                                            │
│                                                                              │
│  1. CORS             Origin must match FRONTEND_URL / CORS_ORIGINS           │
│  2. Security headers CSP, HSTS, nosniff, frame deny, referrer, X-Robots-Tag  │
│  3. RequestContext   X-Request-ID, timing, access log, safe 500 envelope     │
│  4. Rate limiter     600/min per IP · 120/min sensitive · device-token key   │
│  5. TrustedHost/GZip Host allow-list (optional) + response compression       │
│  6. Session auth     public path? skip : cookie → auth_sessions → user_id    │
│                      otherwise 401                                           │
│  7. CSRF guard       unsafe method + session cookie: Origin/Referer check    │
│  8. Client date      X-Liveit-Date → request-local calendar day              │
│  9. Read cache       GET /api safe? key = user:date:path?query → hit?        │
│ 10. Body cap         Content-Length > 2,000,000 → 413 before parsing         │
└───────────────────────────────────┬──────────────────────────────────────────┘
                                    ▼
                    ┌────────────────────────────────────┐
                    │ Route + identity resolution        │
                    │                                    │
                    │ session cookie → user              │
                    │ OR X-Liveit-Token + Device → user  │
                    │ OR public route (no user)          │
                    └────────────────┬───────────────────┘
                                     ▼
              ┌──────────────────────┴───────────────────────┐
              ▼                                              ▼
   WRITE PATH                                    READ PATH
   /api/ingest/*, /api/feedback,                 /api/browser, /api/day/*,
   /api/profile, /api/goals, /api/focus/lock     /api/report, /api/insights,
   ─────────────────────────────                 /api/activity, /api/apps
   Pydantic validates body                       ─────────────────────────────
   day window ±2 days                            Pydantic validates query
   normalize · dedupe · clamp                    SQLAlchemy SELECT
   set_user_scope(user_id)                       user_id filter injected
   transaction: delete bucket + insert / update  aggregate in Python
   audit event where needed                      serialize JSON
   background email (feedback only)              30-second read cache
              └──────────────────────┬───────────────────────┘
                                     ▼
             ┌─────────────────────────────────────────────────┐
             │ RESPONSE                                        │
             │ JSON body                                       │
             │ X-Request-ID · X-Process-Time-Ms                │
             │ X-RateLimit-Limit/Remaining/Reset               │
             │ Cache-Control: no-store                         │
             │ X-Robots-Tag: noindex, nofollow, noarchive      │
             └──────────────────────┬──────────────────────────┘
                                    ▼
                            client / extension
```

The same pipeline as a Mermaid flowchart:

```mermaid
flowchart TD
    A[Client request<br/>headers + query + body] --> B[Cloudflare HTTPS]
    B --> C[CORS allow-list]
    C --> D[Security headers]
    D --> E[RequestContext<br/>id + timer + 500 envelope]
    E --> F[Rate limiter<br/>IP + device token]
    F --> G[TrustedHost / GZip]
    G --> H{Public API path?}
    H -- yes --> K[Body cap and route validation]
    H -- no --> I{Session cookie valid?}
    I -- no --> X[401 Not authenticated]
    I -- yes --> J{Unsafe method?}
    J -- yes --> L{Origin allowed?}
    L -- no --> Y[403 Cross-site request blocked]
    L -- yes --> K
    J -- no --> K
    K --> M[Route + identity resolution<br/>session or device token]
    M --> N{Write or read?}
    N -- write --> O[Pydantic payload<br/>normalize + transaction]
    N -- read --> P[Pydantic query<br/>scoped SQL + aggregate]
    O --> Q[(PostgreSQL / SQLite)]
    P --> Q
    Q --> R[Audit event<br/>background email if feedback]
    R --> S[Response JSON + security headers]
    S --> T[30-second read cache for safe GET]
    T --> A
```

### 2.2 Payload anatomy

| Layer | React dashboard | Browser extension |
|---|---|---|
| Transport | HTTPS | HTTPS |
| Identity | `Cookie: liveit_session=…` | `X-Liveit-Token: lv1_…` + `X-Liveit-Device: <uuid>` |
| Date context | `X-Liveit-Date: YYYY-MM-DD` | day inside the JSON body |
| Read request | `GET /api/browser?days=30&domain=github.com` — no body | `GET /api/focus/lock` — no body |
| Write request | `PATCH /api/profile`, `POST /api/feedback`, `PUT /api/focus/lock` | `POST /api/ingest/browser`, `PUT /api/focus/lock` (`active:false` only) |
| Body validation | Pydantic model, then user scope | Pydantic model, then device-token check |
| Success | JSON + session cookie unchanged | JSON |
| Failure | `401` no session, `403` CSRF, `422` invalid field, `429` limit | `401` token invalid/revoked/expired, `403` active-start, `422` bad payload |

### 2.3 Write trace: `POST /api/ingest/browser`

```text
Extension
  │  POST /api/ingest/browser
  │  X-Liveit-Token: lv1_…
  │  X-Liveit-Device: 8f1c…
  │  {"day":"2026-12-15","browser":"Firefox",
  │   "sites":[{"domain":"github.com","minutes":42,"opens":7}],
  │   "sessions":null}
  ▼
RequestContext  ── body ≤ 2 MB, request-id, timer
  ▼
Rate limiter    ── /api/ingest is sensitive: IP bucket + token bucket
  ▼
Session auth    ── path starts with /api/ingest → public branch (no cookie)
  ▼
Router          ── require_device_user()
                    ├─ hash X-Liveit-Token
                    ├─ SELECT devices WHERE token_hash=… AND revoked=false
                    ├─ check expiry
                    ├─ bind device id on first use
                    └─ set_user_scope(user_id)
  ▼
Payload         ── BrowserIngestPayload: day ±2, browser ≤40,
                    sites ≤2000, sessions ≤2000
  ▼
Normalize       ── drop loopback, strip www., collapse duplicates,
                    clamp minutes, bound sessions to 2 days
  ▼
Transaction     ── DELETE browser_usage/browser_sessions
                    WHERE user_id AND day AND browser AND device
                    INSERT normalized rows
                    COMMIT
  ▼
Response        ── {"ok":true,"day":"2026-12-15","browser":"Firefox",
                    "sites":1,"sessions":0}
```

### 2.4 Read trace: `GET /api/browser?days=30`

```text
Dashboard
  │  GET /api/browser?days=30
  │  Cookie: liveit_session=…
  │  X-Liveit-Date: 2026-12-15
  ▼
Session auth   ── cookie → auth_sessions → user_id
  ▼
Read cache     ── key = user_id:2026-12-15:/api/browser?days=30
                  hit? return cached JSON (≤30 s)
  ▼
Router         ── current_user_id(); Pydantic clamps days
  ▼
SQLAlchemy     ── event listener injects:
                    WHERE user_id = :current_user
                  SELECT browser_usage
                    WHERE day BETWEEN :start AND :today
                  SELECT browser_sessions
                    WHERE day BETWEEN :start AND :today
  ▼
Aggregation    ── period totals, previous period, per-day series,
                  domains, sessions, weekday/hour rhythm
  ▼
Response       ── JSON + no-store + rate-limit headers
  ▼
Read cache     ── store body for the next 30 s
```

### 2.5 Query system: why one user cannot read another

```text
Request cookie / device token
        │
        ▼
resolve_request_user()  ── sets context variable current_user_id
        │
        ▼
SQLAlchemy Session
        │  before execute:
        │    with_loader_criteria(UserOwned, user_id == current_user_id)
        ▼
SELECT … FROM browser_usage
WHERE day BETWEEN :start AND :today
   AND user_id = :current_user_id      ← injected automatically
        │
        ▼
Python aggregation → JSON

Writes always set user_id explicitly.
Legacy pre-isolation rows live under user_id = -1 and are unreachable.
```

### 2.6 Status-code decision tree

```text
Is the path public?
├─ yes → continue
└─ no  → valid liveit_session cookie?
          ├─ no  → 401 Not authenticated
          └─ yes → unsafe method with cookie?
                    ├─ yes → Origin/Referer allowed?
                    │         ├─ no  → 403 Cross-site request blocked
                    │         └─ yes → continue
                    └─ no  → continue
Body > 2 MB?                         → 413 payload_too_large
Device route + invalid/expired token? → 401
Device route + active:true focus?     → 403
Pydantic validation fails?            → 422
Feedback > 5/hour?                    → 429
Logout while focus lock active?       → 409
Unhandled exception?                  → 500 {error.code=internal_error}
```

### Auth rules

| Access | How |
|---|---|
| Public | `/api/auth/*`, `/api/health`, `/api/ready`, `/api/ingest/*` |
| Browser session | `liveit_session` HttpOnly cookie on every other `/api/*` |
| Device token | `/api/ingest/usage`, `/api/ingest/browser`; `GET /api/focus/lock`; `PUT /api/focus/lock` **only to stop** |
| Public pages | `/`, `/about`, legal pages, `robots.txt`, `sitemap.xml`, `/.well-known/security.txt` |

Device clients send both headers:

```http
X-Liveit-Token: lv1_…
X-Liveit-Device: <random install id>
```

The token is 256-bit random and stored only as SHA-256. The first device that
uses it is bound to it; using it from another device revokes every token and
session for that account.

Browser clients send:

```http
Cookie: liveit_session=…
X-Liveit-Date: 2026-12-15
```

`X-Liveit-Date` sets the user's local calendar day; without it the server date
is used. This keeps "today", focus sessions and day buckets from shifting around
UTC midnight.

Common response headers:

| Header | Meaning |
|---|---|
| `X-Request-ID` | Request/correlation id |
| `X-Process-Time-Ms` | Server processing time |
| `X-RateLimit-Limit` / `Remaining` / `Reset` | Sliding-window budget |
| `Retry-After` | Present on `429` |
| `X-Robots-Tag: noindex, nofollow, noarchive` | `/app` and `/api` |
| `Cache-Control: no-store` | API responses |
| CSP / HSTS / nosniff / frame deny / referrer policy | All responses |

Errors use either a plain `{"detail": "…"}` or the middleware envelope:

```json
{
  "detail": "Too many requests. Slow down and try again.",
  "error": {
    "code": "rate_limited",
    "message": "Too many requests. Slow down and try again.",
    "request_id": "…"
  }
}
```

Status codes used: `200`, `201`, `204`, `302` (OAuth), `400`, `401`, `403`,
`404`, `409` (focus mode blocks sign-out), `413` (body > 2 MB), `422`
(validation), `429`, `500`.

---

## 3. Module map

```text
backend/
├── app/
│   ├── main.py              app factory, middleware wiring, routes, startup migrations
│   ├── database.py          engine, session factory, SQLite/Postgres URL handling
│   ├── models.py            all SQLAlchemy tables
│   ├── scope.py             session/device auth, user context, profile, token helpers
│   ├── timeutil.py          local date/time context (X-Liveit-Date)
│   ├── scoring.py           focus score, streaks, heat levels
│   ├── focus_split.py       focus-app vs other-screen accounting
│   ├── patterns.py          weekday/hour rhythm and consistency
│   ├── seed.py              default intentions / starter data helpers
│   ├── seo.py               server-rendered metadata, JSON-LD, sitemap, robots
│   ├── core/
│   │   ├── settings.py      environment configuration
│   │   ├── middleware.py    request id, rate limit, security headers, CORS support
│   │   ├── audit.py         JSONL + structured security audit events
│   │   ├── mailer.py        SMTP feedback delivery (best effort)
│   │   ├── ids.py           UUIDv7 public ids
│   │   ├── logging.py       request-id-aware logging
│   │   ├── exceptions.py    exception → safe response mapping
│   │   └── health.py        /api/health and /api/ready payloads
│   └── routers/
│       ├── auth.py          Google OAuth, sessions, logout
│       ├── profile.py       settings and tracking flags
│       ├── devices.py       device token create/list/revoke
│       ├── goals.py         goals, intention, focus sessions
│       ├── focus.py         focus lock state and history
│       ├── ingest.py        phone usage ingest (reserved for Android app)
│       ├── browser.py       browser ingest + browser reports
│       ├── activity.py      heatmap and day summaries
│       ├── analytics.py     charts and per-app series
│       ├── apps.py          app overview and app detail
│       ├── day.py           one-day report
│       ├── report.py        average-day report
│       ├── insights.py      period comparison and coaching
│       ├── patterns.py      weekday/hour rhythm
│       ├── metrics.py       signed-in aggregate scoreboard
│       ├── export.py        full JSON export
│       ├── setup.py         which trackers have synced
│       └── feedback.py      feedback storage + email + per-account cap
├── tests/                   unittest suites (unittest suites)
├── requirements.txt
├── pyproject.toml
└── Dockerfile               multi-stage UI + API image, non-root user
```

### Startup

`lifespan()` in `main.py`:

1. `Base.metadata.create_all()` — creates missing tables.
2. `_ensure_public_ids()` — backfills UUIDv7 public ids.
3. Forward-only migrations gated by `schema_meta`:
   - profile columns,
   - browser device columns,
   - user isolation,
   - token hashing,
   - device expiry,
   - SQLite unique rebuild,
   - legacy token migration and quarantine.
4. Recomputes daily stats once.
5. Serves normally.

Production uses Postgres/Neon; local fallback is SQLite at
`backend/data/liveit.db` or `/data/liveit.db` in Docker.

---

## 4. Authentication flows

### Google OAuth

```mermaid
sequenceDiagram
    participant U as User
    participant B as Browser
    participant A as Liveit API
    participant G as Google
    U->>B: Click Sign in
    B->>A: GET /api/auth/google/login
    A->>B: 302 Google + state cookie
    B->>G: Consent
    G->>B: 302 callback?code&state
    B->>A: GET /api/auth/google/callback
    A->>A: compare state (constant time)
    A->>G: POST token endpoint
    G-->>A: access token
    A->>G: GET userinfo
    G-->>A: sub, email, email_verified, name, picture
    A->>A: upsert user, create hashed session
    A->>B: 302 /app + HttpOnly liveit_session
```

- Only `email_verified` Google accounts are accepted.
- `ALLOWED_EMAILS` (optional) restricts sign-in to a comma-separated list.
- Session cookie: `HttpOnly`, `SameSite=Lax`, `Secure` whenever the request is
  HTTPS, 30 days by default.
- OAuth state cookie: 10 minutes, same flags.

### Device pairing and focus lock

```mermaid
sequenceDiagram
    participant D as Dashboard
    participant E as Extension
    participant A as Liveit API
    D->>A: POST /api/devices {name}
    A-->>D: raw token shown once
    D->>E: postMessage liveit-pair {token}
    E->>E: store token + account
    loop every minute / on dashboard load
        E->>A: POST /api/ingest/browser + X-Liveit-Token/Device
        A-->>E: {ok:true}
        E->>A: GET /api/focus/lock
        A-->>E: active, ends_at, allowed_domains
    end
    Note over E,A: PUT /api/focus/lock active=false is allowed<br/>with a device token (emergency stop).<br/>active=true requires a browser session.
```

---

## 5. API catalogue

All paths are relative to the deployment origin. `Body` is JSON unless stated.

### Auth

| Method | Path | Access | Input | Output |
|---|---|---|---|---|
| `GET` | `/api/auth/config` | public | — | `{google: bool}` |
| `GET` | `/api/auth/google/login` | public | — | `302` to Google + state cookie |
| `GET` | `/api/auth/google/callback` | public | query `code`, `state`, optional `error` | `302 /app` + session cookie |
| `GET` | `/api/auth/me` | public | session cookie (optional) | `{user: null}` or user object |
| `POST` | `/api/auth/logout` | session | — | `{ok: true}`; `409` if a focus lock is active |
| `POST` | `/api/auth/logout-all` | session | — | `{ok: true}`; revokes every session + device token |

User object:

```json
{
  "id": "019b…",
  "email": "you@example.com",
  "name": "You",
  "picture": "https://lh3.googleusercontent.com/…"
}
```

### Profile and devices

| Method | Path | Access | Input | Output |
|---|---|---|---|---|
| `GET` | `/api/profile` | session only | — | profile settings |
| `PATCH` | `/api/profile` | session | partial profile | updated profile |
| `GET` | `/api/devices` | session | — | `{devices: [...]}` |
| `POST` | `/api/devices` | session | `DeviceCreate` | `{device, token}` (token shown once) |
| `POST` | `/api/devices/{device_id}/revoke` | session | — | `{device}` |
| `POST` | `/api/devices/revoke-all` | session | — | `{revoked: n}` |

`ProfileUpdate`:

```json
{
  "name": "string ≤80",
  "handle": "string ≤80",
  "daily_focus_goal": 30,
  "screen_budget": 30,
  "late_night_start": 22,
  "late_night_end": 6,
  "week_start": 0,
  "track_apps": true,
  "track_opens": true,
  "track_touches": true,
  "track_reels": true,
  "overlay_bubble": false,
  "sync_interval_minutes": 15,
  "focus_allowed_packages": ["com.example.app"],
  "focus_allowed_domains": ["github.com"]
}
```

Ranges: goal 30–720, budget 30–1440, hours 0–23, week start 0–6, sync
5–120, lists max 200 entries. Packages must look like `a.b`; domains are
normalized and validated.

`DeviceCreate`:

```json
{ "name": "Work laptop" }
```

Device list fields: `id`, `name`, `token_hint`, `bound`, `created_at`,
`last_seen`, `revoked`, `revoked_reason`.

### Goals, intention, focus sessions

| Method | Path | Access | Input |
|---|---|---|---|
| `GET` | `/api/goals?day=YYYY-MM-DD` | session | optional day (defaults to client today) |
| `POST` | `/api/goals` | session | `{title ≤240, category ≤40, day?}` |
| `POST` | `/api/goals/carry-over` | session | — |
| `PATCH` | `/api/goals/{goal_id}` | session | `{title?, category?, done?}` |
| `DELETE` | `/api/goals/{goal_id}` | session | — |
| `PUT` | `/api/intention` | session | `{text ≤280, day?}` |
| `POST` | `/api/focus-sessions` | session | `{minutes 1–240, label ≤120}` |

`GET /api/goals` returns the day plan, goal list, progress and that day's focus /
screen totals.

### Focus lock

| Method | Path | Access | Input |
|---|---|---|---|
| `GET` | `/api/focus/lock` | session **or device token** | — |
| `PUT` | `/api/focus/lock` | session starts/stops; device token **stop only** | `FocusLockUpdate` |
| `GET` | `/api/focus/stats?days=7..365` | session | — |

`FocusLockUpdate`:

```json
{
  "active": true,
  "minutes": 25,
  "label": "Deep work"
}
```

`minutes` is 0–240; 0 is valid for a stop. A device token sending
`active: true` gets `403`.

`GET` response:

```json
{
  "active": true,
  "ends_at": "2026-12-15T10:25:00+00:00",
  "ends_at_epoch_ms": 1765794300000,
  "remaining_seconds": 1200,
  "label": "Deep work",
  "allowed": ["com.example.app"],
  "allowed_domains": ["github.com", "docs.python.org"]
}
```

### Browser ingest and reports

`POST /api/ingest/browser` — device token only.

```json
{
  "day": "2026-12-15",
  "browser": "Firefox",
  "sites": [
    {
      "domain": "github.com",
      "label": "GitHub",
      "category": "Work",
      "minutes": 42,
      "opens": 7
    }
  ],
  "sessions": [
    {
      "domain": "github.com",
      "label": "GitHub",
      "start": "2026-12-15T09:00:00",
      "end": "2026-12-15T09:42:00",
      "minutes": 42
    }
  ]
}
```

Limits: `browser ≤40`, `sites ≤2000`, `sessions ≤2000`; `day` within ±2 days
of client today; site/session minutes 0–1440; sessions longer than 2 days are
discarded; duplicate domains collapse to one row; `localhost`/loopback and
`www.` prefixes are dropped. `sessions: null` skips replacing session rows;
an empty list replaces with empty.

Responses: newest sync replaces that day/browser/device bucket and returns
`{ok, day, browser, sites, sessions}`.

| Method | Path | Access | Query |
|---|---|---|---|
| `GET` | `/api/browser` | session | `days=30` (1–366), `domain?`, `light=false` |

Returns summary, previous-period comparison, daily series, weekday/hour rhythm,
domain rows and site sessions. `light=true` omits the heavyweight series.

### Phone usage ingest (reserved for future Android app)

`POST /api/ingest/usage` — device token only.

```json
{
  "day": "2026-12-15",
  "screen_minutes": 354,
  "focus_minutes": null,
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
      "package": "com.notion.id",
      "app_name": "Notion",
      "start": "2026-12-15T09:00:00",
      "end": "2026-12-15T09:44:00",
      "minutes": 44
    }
  ]
}
```

Limits: `apps ≤600`, `hourly ≤24`, `sessions ≤2000`, minutes 0–1440,
counts up to 1,000,000, day ±2. Private packages (camera, recorder, dialer,
contacts, settings, system UI) are dropped. `hourly: null`/`sessions: null`
keeps existing data instead of replacing it.

### Activity, analytics, reports

| Method | Path | Query / path | Returns |
|---|---|---|---|
| `GET` | `/api/activity?range=four|year|month|week` | range | heatmap cells, stats, today rows |
| `GET` | `/api/analytics?days=30` | 1–365 | series, apps, weekdays, hours |
| `GET` | `/api/apps?days=30` | 1–365 | app overview |
| `GET` | `/api/apps/{package}/analysis?days=30` | 1–365 | per-app deep analysis |
| `GET` | `/api/day/{YYYY-MM-DD}` | date | one-day summary, apps, categories, hourly, sessions |
| `GET` | `/api/report?days=30` | 1–365 | average-day report |
| `GET` | `/api/patterns?days=30` | 7–365 | weekday/hour rhythm, consistency, streaks |
| `GET` | `/api/insights?days=7` | 7–90 | period-over-period comparison and coaching |
| `GET` | `/api/usage/analysis?days=30` | 1–365 | usage analysis |
| `GET` | `/api/setup/status` | — | which trackers have ever synced |
| `GET` | `/api/export?days=365` | 1–3650 | full JSON workspace export |

`/api/setup/status` response:

```json
{
  "today": "2026-12-15",
  "phone": { "connected": false, "days": 0, "last_day": null },
  "browser": { "connected": true, "days": 8, "last_day": "2026-12-15" }
}
```

### Metrics

| Method | Path | Access | Query |
|---|---|---|---|
| `GET` | `/api/metrics/summary?days=30` | **session** | 1–365 |

Aggregate-only counts: users, new users, connected users, paired devices, focus
sessions/minutes, screen/browser minutes, active users, activation rate, daily
series. No emails, ids, domains or per-user rows. Cached 60 seconds in-process.

### Feedback

`POST /api/feedback` — session only.

```json
{
  "message": "string ≤4000",
  "rating": 5,
  "email": "optional@example.com",
  "page": "/app/settings",
  "platform": "Firefox · desktop"
}
```

At least one of `message`/`rating` is required; `rating` is 1–5; only one email
address (commas/semicolons rejected). Stored in `feedback`, then emailed to
`FEEDBACK_EMAIL_TO` when SMTP is configured. Max **5 per account per hour**.
Response: `{ok: true, id: n}`.

### Health / discovery

| Method | Path | Access | Notes |
|---|---|---|---|
| `GET` | `/api/health` | public | status, app, version, env, build, uptime |
| `GET` | `/api/ready` | public | database readiness |
| `GET` | `/robots.txt` | public | allows public pages; disallows `/app/`, `/api/`, `/ready` |
| `GET` | `/sitemap.xml` | public | `/`, `/about`, legal pages |
| `GET` | `/.well-known/security.txt` | public | disclosure contact |

### Pages

`/`, `/about`, `/privacy`, `/terms`, `/cookies`, `/data-deletion`,
`/accessibility`, `/contact`, `/complaints` are server-rendered with
route-specific title/description/canonical/OG/JSON-LD and a `<noscript>` copy.
`/app/*` is the client-rendered dashboard and is `noindex`.

### Quick curl examples

```bash
BASE=https://liveit.site

# 1. Extension: replace one day of browser totals
curl -X POST "$BASE/api/ingest/browser" \
  -H 'Content-Type: application/json' \
  -H "X-Liveit-Token: $DEVICE_TOKEN" \
  -H "X-Liveit-Device: $INSTALL_ID" \
  --data @browser-day.json

# 2. Extension: read / stop the focus lock
curl "$BASE/api/focus/lock" \
  -H "X-Liveit-Token: $DEVICE_TOKEN" \
  -H "X-Liveit-Device: $INSTALL_ID"

curl -X PUT "$BASE/api/focus/lock" \
  -H 'Content-Type: application/json' \
  -H "X-Liveit-Token: $DEVICE_TOKEN" \
  -H "X-Liveit-Device: $INSTALL_ID" \
  -d '{"active":false,"minutes":0,"label":"Stopped"}'

# 3. Dashboard: session-authenticated write
curl -X PATCH "$BASE/api/profile" \
  -b "liveit_session=$SESSION_COOKIE" \
  -H 'Content-Type: application/json' \
  -H 'X-Liveit-Date: 2026-12-15' \
  -d '{"daily_focus_goal":180}'

# 4. Feedback
curl -X POST "$BASE/api/feedback" \
  -b "liveit_session=$SESSION_COOKIE" \
  -H 'Content-Type: application/json' \
  -d '{"rating":5,"message":"The focus timer is great.","page":"/app"}'
```

---

## 6. Payload models and validation

Pydantic v2 validates every JSON body. Important constraints:

| Model | Fields / limits |
|---|---|
| `DeviceCreate` | `name` ≤80, default `Device` |
| `ProfileUpdate` | as listed above; lists max 200 |
| `GoalCreate` | `title` 1–240, `category` ≤40, `day` optional |
| `GoalUpdate` | title/category/done optional |
| `IntentionUpdate` | `text` ≤280, `day` optional |
| `SessionCreate` | `minutes` 1–240, `label` ≤120 |
| `FocusLockUpdate` | `active` bool, `minutes` 0–240, `label` ≤80 |
| `BrowserIngestPayload` | `sites` ≤2000, `sessions` ≤2000 |
| `BrowserSitePayload` | domain 1–253, label ≤180, category ≤60, minutes 0–1440, opens ≥0 |
| `BrowserSessionPayload` | domain 1–253, label ≤180, minutes 1–1440, start/end datetime |
| `UsagePayload` | `apps` ≤600, `hourly` ≤24, `sessions` ≤2000 |
| `AppPayload` | package 1–180, app_name 1–253, category ≤60, minutes 0–1440, counts ≥0 |
| `HourlyPayload` | hour 0–23, minutes 0–1440 |
| `SessionPayload` | package 1–180, app_name ≤253, minutes 1–1440 |
| `FeedbackCreate` | message ≤4000, rating 1–5, email ≤200, page ≤160, platform ≤120 |

Request body size is capped at **2 MB** before parsing. Larger requests get
`413 payload_too_large`.

---

## 7. Database model

Every user-owned table carries `user_id`. SQLAlchemy’s
`with_loader_criteria(UserOwned, …)` automatically filters reads to the current
request’s user; writes set `user_id` explicitly. This is enforced by the
cross-user/IDOR tests.

```mermaid
erDiagram
    users ||--o{ auth_sessions : "owns sessions"
    users ||--|| profile : "has settings"
    users ||--o{ devices : "pairs"
    users ||--o{ browser_usage : "writes"
    users ||--o{ browser_sessions : "writes"
    users ||--o{ daily_stats : "derives"
    users ||--o{ app_usage : "future Android"
    users ||--o{ app_sessions : "future Android"
    users ||--o{ hourly_stats : "future Android"
    users ||--o{ focus_sessions : "logs"
    users ||--o{ goals : "sets"
    users ||--o{ day_plans : "sets"
    users ||--o{ feedback : "sends"
```

| Table | Purpose |
|---|---|
| `users` | Google account (`google_sub`, email, name, picture, public id) |
| `auth_sessions` | hashed browser sessions with expiry |
| `devices` | hashed device tokens, binding, expiry, revocation |
| `profile` | goals, budget, tracking flags, allowlists, focus lock |
| `daily_stats` | derived daily totals, focus/screen split, score |
| `app_usage` / `app_sessions` / `hourly_stats` | reserved for the future Android app |
| `browser_usage` / `browser_sessions` | extension site totals and visits |
| `focus_sessions` | completed focus blocks |
| `goals` | daily goals |
| `day_plans` | daily intention |
| `feedback` | feedback note, rating, account, page, platform, emailed flag |

Public ids are UUIDv7 (`users`, `goals`, `devices`, `focus_sessions`). Internal
integer ids never leave the server.

### Day ownership and source separation

- Browser sync replaces only the browser’s day/browser/device bucket.
- Phone ingest (when the Android app returns) replaces only the phone day.
- Focus sessions append.
- `daily_stats` is derived; browser minutes are never mixed into phone screen
  time.
- Legacy pre-isolation rows are quarantined under `user_id = -1` and cannot be
  read by any account.

---

## 8. Security model

- **OAuth only**; no passwords stored.
- Session and device tokens are random 256-bit values stored as SHA-256 hashes.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, 30-day default.
- **CSRF:** same-site cookie + Origin/Referer checks on unsafe requests that
  carry a session cookie; device-token clients are exempt.
- **CORS:** allow-list from `FRONTEND_URL`/`CORS_ORIGINS`; no wildcard with
  credentials.
- **Headers:** CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`, COOP/CORP, `X-Robots-Tag`.
- **Rate limits:** 600/min general, 120/min for auth/ingest/devices/feedback/token
  rotation; per-IP and per-device-token buckets.
- **Least privilege:** device tokens read only the focus lock, can only stop a
  lock, and cannot read the profile. Starting a lock needs a browser session.
- **Body cap:** 2 MB.
- **Feedback:** 5 notes/hour/account; SMTP delivery is best-effort.
- **No third-party JavaScript/analytics**; fonts and assets are self-hosted.
- **Audit log:** JSONL + structured logs, no tokens or request bodies.
- **Container:** runs as unprivileged `liveit`; no `.env` or signing material in
  deploy artifacts.
- **Dependencies:** `pip-audit` and `npm audit --omit=dev --audit-level=high` in
  CI; Dependabot for pip, npm and Actions.

---

## 9. Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | SQLite `./data/liveit.db` | Postgres/Neon or SQLite |
| `TZ` | `UTC` | local day buckets |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty | Google OAuth |
| `OAUTH_REDIRECT_URI` | `FRONTEND_URL/api/auth/google/callback` | OAuth callback |
| `FRONTEND_URL` | `http://localhost:8180` | redirects + CORS |
| `PUBLIC_BASE_URL` | inferred | canonical/sitemap origin |
| `ALLOWED_EMAILS` | empty | optional sign-in allow-list |
| `SESSION_COOKIE_SECURE` | `false` | force Secure cookie |
| `SESSION_DAYS` | `30` | session lifetime |
| `CORS_ORIGINS` | empty | extra allowed origins |
| `APP_ENV` | `dev` | `dev`, `staging`, `prod`, `test` |
| `LOG_LEVEL` / `LOG_JSON` / `LOG_SLOW_MS` | `INFO` / prod JSON / 800 | logging |
| `TRUSTED_HOSTS` | derived in prod | Host allow-list. Unset outside prod disables it; unset in prod derives hosts from configured public origins (plus loopback for health probes). Setting it explicitly, including empty, overrides that default. |
| `TRUST_PROXY_HEADERS` | `false` | trust proxy XFF/CF headers |
| `SECURITY_HEADERS` / `HSTS_ENABLED` | `true` / prod | headers |
| `RATE_LIMIT_ENABLED` / `_PER_MINUTE` / `_SENSITIVE_PER_MINUTE` / `_WINDOW_SECONDS` | `true` / 600 / 120 / 60 | limits |
| `AUDIT_LOG_ENABLED` / `AUDIT_LOG_PATH` | `true` / `data/audit.jsonl` | audit |
| `DEVICE_TOKEN_DAYS` | `180` | sliding device-token expiry |
| `FEEDBACK_EMAIL_TO` | `crzyfprojects@gmail.com` | feedback inbox |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` / `SMTP_STARTTLS` | empty / 587 / empty / empty / empty / true | feedback mail |
| `GOOGLE_SITE_VERIFICATION` / `BING_SITE_VERIFICATION` | empty | search-console meta tags |

Production checklist: `APP_ENV=prod`, `SESSION_COOKIE_SECURE=true`,
`PUBLIC_BASE_URL=https://your.domain` (an explicit `TRUSTED_HOSTS=your.domain`
is recommended; leaving it unset derives it from the configured public
origins),
`TRUST_PROXY_HEADERS=true` **only behind a proxy**, and a strong
`DATABASE_URL`.

---

## 10. Run, test and deploy

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Dev server (API + built UI if frontend/dist exists)
.venv/bin/uvicorn app.main:app --reload --port 8180

# Tests
.venv/bin/python -m unittest discover tests -v

# Full project checks (backend + extension)
cd ..
make check

# Docker (from repo root)
docker compose up --build
```

Deploy is handled by `./scripts/deploy.sh` or the GitHub Actions workflow on
`main`. The deploy workflow builds/tests the UI, mirrors `frontend/dist` into
`backend/dist`, stamps the commit into `build_info.py`, deploys to FastAPI
Cloud, and waits for `/api/health` + the new asset before declaring success.

---

## 11. Known limits

- Rate limiting/cache are in-process; multiple workers need Redis or a shared
  limiter.
- No password reset / MFA of its own; Google owns sign-in security.
- Device tokens remain valid until expiry or revocation; use **Sign out
  everywhere** on a shared machine.
- The Android client is not shipped; phone ingest is dormant.
- The browser extension sees the active tab only; native desktop apps are out of
  scope.
- Focus blocking is tab-level, not a network-level VPN/firewall.
- No Redis, queue, pub/sub or worker service; email is a single best-effort
  background task.
