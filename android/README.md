# Liveit for Android

A single-user companion app for today's phone time, app usage, focus mode and tracker settings.

## Screens

- **Today** — screen time, opens, taps, reels, top apps and tracker status.
- **Apps** — every app used today, grouped and filterable.
- **Focus** — a 25/52/90-minute phone timer with an allowlist of apps.
- **Settings** — backend URL and connection test, permissions, tracking, bubble and privacy.

Today and Apps read the phone's own `UsageStatsManager`; they do not need a web sign-in.

## Build

```bash
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

Or open this `android/` folder in Android Studio (Ladybug or newer), let Gradle sync, and run on an API 26+ device or emulator.

The app uses:

- `UsageStatsManager` for per-app foreground time and app opens.
- An `AccessibilityService` for touch interactions, app switches, reel scrolls and focus-mode blocking.
- `SYSTEM_ALERT_WINDOW` for the optional floating Liveit bubble.
- A foreground service + WorkManager for sync.
- OkHttp and `org.json`; no Retrofit or DI framework needed for one screen.

## Backend URL

The app opens with `http://10.0.2.2:8010`, which reaches the host machine from an Android emulator.

For a physical phone on the same Wi-Fi:

1. Run the backend with Docker (`docker compose up --build` from the repo root).
2. Find the computer's LAN IP (`ip addr`, `ifconfig`, or System Settings).
3. In Liveit, set **Backend URL** to `http://<LAN-IP>:8010` and tap Save.
4. Allow port `8010` through the host firewall.

The manifest enables cleartext traffic for local HTTP. Do not ship that setting to production
without HTTPS.

## Permissions

| Permission | Why | Where |
| --- | --- | --- |
| Usage access | Time in app + app opens | Settings → Special app access → Usage access |
| Accessibility | Touch interactions, reel scrolls, focus-mode blocking | Settings → Accessibility → Liveit |
| Display over apps | Floating focus bubble | Settings → Apps → Liveit → Display over other apps |
| Notifications | Keeps the tracker service visible | Runtime prompt |

Liveit requests only the events it needs and sets `canRetrieveWindowContent="false"`.

## What is counted

- **Screen time**: sum of foreground time per package from `queryUsageStats`.
- **App opens**: `ACTIVITY_RESUMED` events for the current day.
- **Touches**: `TYPE_TOUCH_INTERACTION_START` events, attributed to the event package (or the last
  foreground package when the event has none).
- **Reels**: `TYPE_VIEW_SCROLLED` and `TYPE_GESTURE_DETECTION_END` inside Instagram, YouTube,
  TikTok, Snapchat and Facebook. This is an estimate.
- **Focus minutes**: the backend derives focus from app categories (Productivity, Work) and adds
  manual focus sessions created in the web timer.

Counters are stored per day in SharedPreferences and posted as a cumulative daily aggregate.
Every sync replaces the current day's app rows, so repeated syncs are idempotent.

## Sync

- Foreground service: first push after ~20 seconds, then every 5 minutes.
- WorkManager: every 15 minutes when network is available, plus **Sync now**.
- If usage access is missing or nothing has been tracked yet, the worker exits successfully instead
  of retrying in a tight loop.

## Web tracking settings

The web **Settings → Tracking** switches are stored on the backend profile. Before each sync the
tracker reads `GET /api/profile` and:

- skips the sync entirely when **Record app time** is off;
- sends `opens`, `touches` or `reels` as zero when their switch is off.

The Android bubble keeps its own device toggle in the app; it is not controlled by the web page.

## Focus mode

The **Focus** tab starts a phone-side timer and stores its own allowlist. The accessibility
service reads that local lock first; a running phone timer takes precedence over the web lock.

The web **Focus** timer writes its end time to the backend. Pause, reset or finishing the block
clears it. When no phone timer is running, the accessibility service polls
`GET /api/focus/lock` every 15 seconds (and after window changes) and caches the state locally.

When a lock is active:

- any app not in the active allowlist (the phone timer or **Settings → Focus mode**) is sent to the home screen;
- the launcher, phone/dialer, keyboard, notifications, permission prompts and Settings stay
  available so the phone cannot be locked out;
- the cached lock survives a temporary network drop until its end time;
- turning the accessibility service off in Android Settings always stops enforcement.

Focus apps are also classified separately: the backend subtracts their foreground minutes from
"other screen" and adds them to focus. If no focus apps are chosen, productive categories are used
as the fallback. Changing the allowlist reclassifies recorded days.

This is normal accessibility-based blocking, not a device-owner kiosk: it is a strong nudge, not an
unbypassable lock. The phone timer asks for at least one allowed app; an empty web allowlist blocks
every third-party app and leaves only essentials.

## Privacy boundaries

- The app requests **no camera or microphone permission** and reads no screen content.
  The accessibility service is configured with `canRetrieveWindowContent="false"`; it only
  receives event types.
- Camera, voice recorder, phone/dialer, contacts, Settings, system UI and credential screens are
  **excluded** from usage time, sessions, touches and reels in both the tracker and the backend
  ingest guard.
- Websites are recorded as **browser-app time** (for example Chrome), not per URL. Reading URLs
  would require content access, which Liveit avoids.

## Troubleshooting

- **"Can't reach backend"** — check the URL from the phone browser at
  `http://<LAN-IP>:8010/api/health`; make sure phone and computer share a network.
- **No app data** — grant Usage access, open a few apps, then tap Sync now.
- **No touches or reels** — enable the accessibility service; some OEMs reset it after updates.
- **Sync stops overnight** — exempt Liveit from battery optimisation.
- **Today looks wrong after connecting the phone** — expected: the Android aggregate replaces the
  current day's rows with the phone's real UsageStats totals.
