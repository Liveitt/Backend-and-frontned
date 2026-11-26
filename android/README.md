# Liveit for Android

A single-user tracker that feeds the Liveit FastAPI backend.

## Build

1. Open this `android/` folder in Android Studio (Ladybug or newer).
2. Let Gradle sync. If the project has no wrapper, accept Android Studio's offer to generate one.
3. Run on an API 26+ device or emulator.

The app uses:

- `UsageStatsManager` for per-app foreground time and app opens.
- An `AccessibilityService` for touch interactions, app switches and reel scrolls.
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
| Accessibility | Touch interactions, reel scrolls | Settings → Accessibility → Liveit |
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

## Troubleshooting

- **"Can't reach backend"** — check the URL from the phone browser at
  `http://<LAN-IP>:8010/api/health`; make sure phone and computer share a network.
- **No app data** — grant Usage access, open a few apps, then tap Sync now.
- **No touches or reels** — enable the accessibility service; some OEMs reset it after updates.
- **Sync stops overnight** — exempt Liveit from battery optimisation.
- **Today looks wrong after connecting the phone** — expected: the Android aggregate replaces the
  demo values for today only.
