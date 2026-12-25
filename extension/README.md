# Liveit Browser Tracker

A Manifest V3 extension for Chrome, Edge and Firefox. It counts active
browser-tab time and visits by site (hostname only) and syncs a daily
aggregate to your own Liveit backend.

## Install

### Chrome (free, permanent)

1. Open the Liveit listing on the
   [Chrome Web Store](https://chromewebstore.google.com/detail/liveit/obgbgljomgiecamdjhlopehjognoghad)
   and choose **Add to Chrome**.
2. Approve the permissions. It stays installed and updates itself.

### Edge (free, unpacked until the Edge Add-ons listing is live)

1. Download `liveit-browser-extension.zip` from the dashboard
   (`/liveit-browser-extension.zip`) and unzip it.
2. Open `edge://extensions`.
3. Turn on **Developer mode**.
4. Choose **Load unpacked** and select the unzipped folder.
5. Pin the extension if you want the badge and popup visible.

### Firefox (free, permanent)

1. Open the Liveit listing on
   [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/liveit/) and
   choose **Add to Firefox**.
2. Approve the permissions. It stays installed and updates itself.

For a manual or self-hosted build, `frontend/public/liveit-firefox.zip` (built
by `build.sh` — it rewrites the manifest to `background.scripts`, which Firefox
requires) can still be loaded temporarily. Open
`about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and
pick `manifest.json` inside the unzipped folder. Loading
`extension/manifest.json` from the source tree does **not** work — it declares a
service worker, which Firefox ignores, so the add-on would start with no
background script. Stock Firefox removes temporary add-ons on every restart,
which is why the signed store listing is the recommended install.

It is pre-pointed at hosted Liveit. While you are signed in to the dashboard,
the extension connects to your account automatically — no token to copy and
nothing to configure in Settings.

The extension starts tracking immediately. The badge shows today's browser
time; the popup shows minutes and visits per site. It syncs every minute,
when the dashboard loads or refreshes, and whenever **Sync now** is pressed.

## Focus mode

While a focus block is running in the Liveit dashboard, the extension checks
the focus-lock endpoint with your device token. Any top-level site that is not explicitly
exempted is replaced by a full-page focus screen, and is released back to the
site when the block ends. The Liveit dashboard itself is always allowed.

Manage exemptions from **Settings → Focus mode → Allowed websites** in the
dashboard. A domain also covers its subdomains (`github.com` covers
`gist.github.com`). Nothing needs to be configured inside the extension.

## Permissions

| Permission | Why |
| --- | --- |
| `tabs` | Read the active tab's hostname. This is what produces the “read your browsing history” install warning. |
| `storage` | Keep today's totals in the browser until they are synced. |
| `alarms` | Wake the service worker once a minute to count time and sync. |
| `idle` | Stop counting after 15 minutes without input, or when locked. Reading and watching (no keystrokes) keep counting. |
| `webNavigation` | Enforce focus mode before a blocked site starts loading. |
| `unlimitedStorage` | Keep up to 90 days of local daily records for offline retry. |
| Host access | Post to the preconfigured Liveit backend (`liveit.site`, plus the legacy `liveit.fastapicloud.dev` host so older installs keep syncing). Store packages ship only those two origins. |

Local-development origins (`localhost` / `127.0.0.1` on ports 7180 and 8180)
exist in `manifest.json` so an unpacked dev copy can pair with a local backend.
`build.sh` strips them from both published zips, so the store never shows them.
A self-hosted instance requires building from source with its origin added to
`manifest.json`; the published store packages contain only the hosted origins.

## What is stored

- Hostname only, for example `github.com`.
- Minutes and number of visits for that hostname today.
- Session start and end times for the timeline.

Tracking records do not include full URLs, paths, query strings, page content,
form data, cookies or credentials, and none of those are sent to Liveit. During
focus mode the extension temporarily keeps a blocked tab's exact URL in browser
session memory so ending the block can return you to the same page; it is
cleared as soon as the tab is released, navigates away or closes. Focus mode
also uses the current URL to enforce blocks before a blocked site loads.

It runs a small bridge script only on Liveit's own pages so the dashboard can
connect and request a sync; it does not run content scripts on the sites you
visit.

## What it cannot see

A browser extension only sees browser tabs. It cannot see native desktop apps
such as Finder, Excel, Slack desktop or a terminal. Those need a desktop agent
with operating-system permissions; this extension is the browser half only.

## How tracking works

- Only the active tab in the focused browser window counts.
- Switching tabs or domains closes the current visit and starts another.
  Each focus counts as one visit, so “visits” means times you came back to
  that site.
- Losing window focus or being idle for 15 minutes closes the visit.
- A stale visit is capped at the last minute the service worker was awake, so
  an overnight sleep is not counted as one long session.
- Data is sent to `POST /api/ingest/browser`; the dashboard reads `/api/browser`.
- Phone app usage lives in separate tables, so a browser sync never overwrites
  Android data.

## Files

- `manifest.json` — MV3 manifest and permissions.
- `background.js` — active-tab timer, daily aggregate, sync, badge, focus enforcement.
- `bridge.js` — lets the dashboard request a live sync when it loads or refreshes.
- `blocked.html` / `blocked.css` / `blocked.js` — full-page focus screen.
- `options.html` / `options.js` — today's totals, permissions and sync.
- `popup.html` / `popup.js` — today's total and visits, active site, top sites.
- `icons/` — extension icons.

## Rebuild the download zips

After changing any extension file, rebuild the zips the dashboard serves:

```bash
bash extension/build.sh
```

This produces `frontend/public/liveit-browser-extension.zip` (Chrome/Edge),
`frontend/public/liveit-chrome-extension.zip` (the same Chrome build with
Firefox-only manifest keys removed — use this one for the Chrome Web Store),
and `frontend/public/liveit-firefox.zip` (Firefox background-scripts build).
Rebuild the frontend afterwards so `dist/` picks up the new zips.

## Develop

Reload the extension from `chrome://extensions` after changing a file. Open the
service worker console from the extension card for tracking logs and errors.
