# Store listings — Liveit

Status: **Firefox and Chrome are live**.
`extension/manifest.json` is now **1.0.20**: it builds on all fixes from
1.0.3–1.0.19 (liveit.site host/default, automatic pairing reload, tracking
accuracy, exact seconds, offline sync window, update checks/auto-apply,
account-data isolation, focus-lock release, versioned update flag,
sub-minute sessions, startup ordering, midnight badge, popup range, prompt
allowlist release, bounded response timeouts, logout-safe unpair gate,
blocked-page self-release, single midnight open count, backend-URL
validation, self-healing account-mismatch guard, credential-race
serialization, account-bound owner marker, cache-safe focus lock reset,
accurate midnight payload opens, strict URL parsing, options page preserving
typed connection drafts, blocked-page URL allowlist sanitizing, same-origin
bridge messaging and command allowlist, fresh custom-backend trust checks,
clearer save/sync status in Settings), 1.0.13's account-wide day summary
in sync responses so the popup and badge show today's full total — including
time recorded before a reinstall or on another browser — matching the
dashboard, 1.0.14's fix keeping the "Saved without a token" notice in
Settings instead of overwriting it during the periodic status refresh, and
1.0.15's removal of the unnecessary manual server/token form and optional
host permission, 1.0.16's consistent focus-mode blocked page across
restricted sites (stable layout with fixed heading/exemption slots, cached
lock painted immediately, and SPA/history/tab-replacement enforcement), and
1.0.17's exact page-URL restoration so ending focus returns a blocked tab to
the same page or video instead of the site root, and 1.0.18's focus-mode
enforcement and reliability fixes (all open tabs enforced on startup, alarms
and lock changes; expired auth clears local pairing and cached focus data;
updates defer while focus blocks are active; safer domain normalization and
midnight rollover accounting), and 1.0.19's emergency-stop, update-safety and
bridge-hardening fixes (instant local focus release, guarded manual update
restart, view-source focus blocking, initial-route bridge gating, and pairing
that enforces an active focus lock without waiting for sync), and 1.0.20's
tick coalescing and popup focus-poll throttling so bursts of browser events
cannot delay tracking and an open popup does not query the lock endpoint every
2.5 seconds.
Upload 1.0.20 to both stores; existing installs keep syncing through the old
host, which serves the same backend and data.

- Firefox: https://addons.mozilla.org/firefox/addon/liveit/
- Chrome: https://chromewebstore.google.com/detail/liveit/obgbgljomgiecamdjhlopehjognoghad
- Edge: package ready, Add-ons listing not submitted yet.

The published packages contain no localhost/127.0.0.1 development origins, so
the store permission lists only show `liveit.site` and
`liveit.fastapicloud.dev` (the same deployment, kept for older links).

- Chrome Web Store upload: `frontend/public/liveit-chrome-extension.zip`
- Website download / Edge upload: `frontend/public/liveit-browser-extension.zip`
  (served live at `https://liveit.site/liveit-browser-extension.zip`)
- Firefox upload: `frontend/public/liveit-firefox.zip` (the signed AMO copy is
  built from this source tree, except the AMO signature files).

Rebuild all three with `bash extension/build.sh` (the script is not executable
by default). Bump `version` in `extension/manifest.json` first for an update.

---

## Chrome Web Store listing — Liveit

**Live:** https://chromewebstore.google.com/detail/liveit/obgbgljomgiecamdjhlopehjognoghad

### How to publish an update

1. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and sign in with `crzyfprojects@gmail.com`.
2. Pay the one-time $5 developer registration if not done yet.
3. Open the **Liveit** item → **Package → Upload new package** (use **Add new item** only if no listing exists) → upload `frontend/public/liveit-chrome-extension.zip`.
   (It is the same code as `liveit-browser-extension.zip`, with the Firefox-only
   manifest keys removed.)
4. Complete the **Trader declaration** as **non-trader** (free personal
   project; no company, paid tier or paid features).
5. Enable **2-Step Verification** and verify the contact email if prompted.
6. Fill the listing with the text below, upload screenshots + the 128px icon
   from `extension/icons/`, set **Privacy** tab → privacy policy URL.
7. **Submit for review** (usually hours to a couple of days).

### Listing text

- **Name:** Liveit
- **Category:** Productivity
- **Language:** English
- **Short description (132 chars max):**
  Counts browser time and visits per site — hostnames only — and syncs them to your own Liveit dashboard.
- **Detailed description** (Chrome Web Store renders plain text with line
  breaks, not Markdown):

```text
Liveit counts the active browser tab — minutes and visits per site — and syncs a daily aggregate to your own Liveit dashboard, next to focus sessions and browsing history.

What it records:
- The active tab's hostname only (for example github.com)
- Minutes per site and visit counts
- Session start and end times for the timeline

What it never records or sends:
- Page content or form data
- Cookies or credentials
- Keystrokes, messages, camera or microphone
- Paths or query strings in tracking records

Focus mode checks the current tab URL to enforce blocks. While a tab is blocked,
its exact URL is held only in browser session memory so the same page can be
restored when focus ends; it is cleared as soon as the tab is released,
navigates away or closes, and is never included in tracking records or sent to
Liveit.

The extension pauses when you step away, lock the screen, lose window focus or leave the browser idle. It runs a small bridge only on Liveit's own pages so the dashboard can connect and request a sync; it does not run content scripts on the sites you visit.

FOCUS MODE
Start a focus block in the Liveit dashboard and distracting sites are replaced by a calm focus screen until the timer ends. Sites on your allow-list stay reachable. The Liveit dashboard is always allowed, and you can stop the block at any time.

HOW IT WORKS
1. Install the extension and sign in to your Liveit dashboard.
2. The extension connects automatically while the dashboard is open; no token setup is needed.
3. Browse normally. The badge shows today's total; the popup shows minutes, visits and top sites; the dashboard shows the full history.
4. The extension syncs every minute, when a visit ends, and when the dashboard loads or you press Sync now.

PRIVACY
Liveit records hostnames only. Every account has its own isolated workspace, device tokens are stored as hashes, and traffic uses HTTPS. There are no ads, third-party analytics or tracking pixels. Export your data as JSON from Settings or request deletion from the data-deletion page.

Liveit is free forever — no paid tier, trial or credit card. Donations are optional and unlock nothing.

The Android app is not part of this release and is coming later. The browser extension is the tracker available today.

Privacy policy: https://liveit.site/privacy
```

- **Website:** https://liveit.site
- **Privacy policy:** https://liveit.site/privacy
- **Support email:** crzyfprojects@gmail.com

### Privacy practices (Chrome/Edge form)

- **Single purpose:** count active browser-tab time by hostname and sync it to
  the user's own Liveit dashboard.
- **Data collected:** personally identifiable information (the account email
  passed from the signed-in dashboard for pairing, stored locally),
  authentication information (the device token, stored locally and sent to the
  user's own backend), web history (active-tab hostnames and visit times) and
  user activity (minutes per site). Tracking records contain no page content,
  full URLs, paths, queries, form data or credentials. Focus mode checks tab
  URLs to enforce blocks and keeps a blocked tab's exact URL only in browser
  session memory so it can be restored when the block ends; that URL is never
  added to tracking data or sent to Liveit.
- **Data use:** app functionality and syncing only. No advertising, profiling,
  sale or sharing.
- **Remote code:** No.
- **Encryption:** data is sent over HTTPS.
- **Privacy policy:** https://liveit.site/privacy

### Permission justification (for the review form)

- `tabs` — read the active tab's hostname so time and visits can be counted
  per site. Tracking stores only the hostname. Focus mode also checks tab URLs
  to enforce blocks and briefly retains a blocked tab's URL in browser session
  memory so it can restore that page when the block ends.
- `storage` — keep per-site totals and up to 90 days of daily records in the
  browser until synced.
- `unlimitedStorage` — keep up to 90 days of local daily records for offline
  retry without hitting the standard storage quota.
- `alarms` — wake once a minute to account and sync time.
- `idle` — stop counting when the computer is idle or locked (audible tabs
  keep counting until the screen locks).
- `webNavigation` — enforce focus mode before a blocked site starts loading.
- Host access (`liveit.site`, `liveit.fastapicloud.dev`) — POST the daily
  aggregate to the user's own Liveit backend. Both are the same hosted app;
  the second is the previous address, kept so existing installs keep working.
  Published packages contain no localhost origins; those are stripped by
  `build.sh` and exist only in the unpacked dev build.

### Screenshots (1280×800 or 640×400, at least 1)

Use the ready 1280×800 images in `docs/edge-store/`:

1. `01-browser-overview.png` — Browser page with per-site minutes and visits.
2. `02-browser-insights.png` — site timelines and usage over time.
3. `03-focus-mode.png` — the Focus timer and focus lock.

Store icon: `extension/icons/icon128.png` (128×128).

### After the first publish

Later updates: bump `version` in `extension/manifest.json`, run
`bash extension/build.sh`, upload `frontend/public/liveit-chrome-extension.zip`
to the same store item.

---

## Microsoft Edge Add-ons (Partner Center) — free

The package is the **same Chromium build** as Chrome:
`frontend/public/liveit-chrome-extension.zip` (version 1.0.20).
`liveit-browser-extension.zip` is the identical copy used by the website
download link. No separate Edge manifest is needed.

### Publish steps (about 20 minutes + review)

1. Sign in at
   [Partner Center → Microsoft Edge](https://partner.microsoft.com/dashboard/microsoftedge/overview)
   with a Microsoft account and complete the free developer enrollment if
   prompted. No fee, unlike Chrome. If the Edge workspace or "Get started"
   card isn't visible, open
   [Account settings → Programs](https://partner.microsoft.com/dashboard/account/v3/settings/programs)
   and enroll there. The Edge program requires a **personal** Microsoft account
   (Outlook/Live/Hotmail); work or school accounts can't enroll, even when they
   can sign in to Partner Center.
2. **Create new extension** (or **New product → Extension**) and upload
   `frontend/public/liveit-browser-extension.zip`.
3. **Store listing** — paste the values below. Edge requires one language
   (English) and validates every field marked with `*`.
4. **Availability** — public, all markets.
5. **Properties** — category **Productivity**, website, support email,
   privacy policy. Declare browsing-activity collection: hostnames and minutes
   only, sent to the user's own Liveit backend.
6. **Certification notes** — paste the block below. This is where reviewers
   learn how to test without an account.
7. Submit. Certification usually takes 1–7 business days; approval arrives by
   email. Updates to the same product keep the same store URL.

### Store listing values

- **Display name:** Liveit
- **Short description (≤132 chars):**
  Counts browser time and visits per site — hostnames only — and syncs them to your own Liveit dashboard.
- **Description (250–10,000 chars):**

```text
Liveit counts the active browser tab — minutes and visits per site — and syncs a daily aggregate to your Liveit dashboard, next to focus sessions and your browsing history.

What it records: the active tab's hostname only (for example github.com), minutes per site, visit counts, and session start/end times for the timeline.

What it never records or sends: page content, form data, cookies, credentials, or paths and queries in tracking records. A small bridge script runs only on Liveit's own pages so the dashboard can connect and request a sync; it does not run content scripts on the sites you visit. Counting pauses the moment you step away, lock the screen, or switch windows.

Focus mode: during an active focus session, sites outside your allow-list are blocked until it ends. To enforce blocks the extension checks the current tab URL, and while a tab is blocked the exact URL stays only in browser session memory so the same page can be restored when focus ends. It is cleared as soon as the tab is released, navigates away or closes, and is never sent to Liveit.

Install it and it is already connected to hosted Liveit — just browse, then open the Browser page on your dashboard.
```

- **Category:** Productivity
- **Language:** English
- **Website:** https://liveit.site
- **Privacy policy:** https://liveit.site/privacy
- **Support email:** crzyfprojects@gmail.com
- **Search terms (≤7, 30 chars each):** browser time tracker, screen time, focus mode, website blocker, productivity tracker, time tracking, digital wellbeing
- **Store logo:** `docs/edge-store/logo-300.png` (300×300)
- **Screenshots (1280×800, up to 6):**
  - `docs/edge-store/01-browser-overview.png`
  - `docs/edge-store/02-browser-insights.png`
  - `docs/edge-store/03-focus-mode.png`

### Certification notes (paste)

```text
TESTING WITHOUT AN ACCOUNT
Liveit counts active-tab time locally. Install it, browse a few ordinary sites
for a minute, then open the toolbar popup: today's total and top sites appear
without any sign-in. Syncing and focus mode need a free Liveit account at
https://liveit.site (Google sign-in, open registration, no invite).
When that dashboard is open the extension pairs automatically; no token setup
is needed. All features are free.

PERMISSIONS
- tabs: read the active tab's hostname to count time and visits per site.
  Tracking stores only the hostname. Focus mode checks tab URLs to block
  restricted sites and briefly retains a blocked tab's URL in browser session
  memory so it can restore that page when the block ends.
- storage: keep today's per-site totals in the browser until synced.
- alarms: wake once a minute to count; periodic sync.
- idle: stop counting when the computer is idle or locked.
- webNavigation: enforce focus mode before a blocked site loads.
- Host access https://liveit.site and https://liveit.fastapicloud.dev: POST
  the daily aggregate to the user's own backend. Both are the same app; the
  second is its previous address. No localhost origins are in this package.

No page content, form data, cookies or credentials are read or transmitted,
and tracking records contain only hostnames, minutes and visit times. Focus
mode checks tab URLs to enforce blocks and keeps a blocked tab's URL only in
browser session memory to restore it afterward; that URL is cleared when the
tab is released, navigates away or closes and is never sent to Liveit. Privacy
policy: https://liveit.site/privacy
```

### After approval

1. Add the Edge store URL to the site's install options
   (`frontend/src/pages/Extension.tsx`, `Browser.tsx`, `Setup.tsx`).
2. Updates: bump `version`, run `bash extension/build.sh`, upload the same
   Chromium zip to the existing Partner Center product.

---

## Firefox Add-ons (addons.mozilla.org) — **live**

Live at `https://addons.mozilla.org/firefox/addon/liveit/`.
`extension/manifest.json` is now **1.0.20**; upload it to replace the older
store version. Release notes for 1.0.5–1.0.20 are in the sections below.

### Build and validation (done)

- Build: `bash extension/build.sh` → `frontend/public/liveit-firefox.zip`
  (same source as Chrome, but `background.scripts` instead of the
  `service_worker` manifest Firefox requires).
- Validation: `npx addons-linter frontend/public/liveit-firefox.zip` →
  **0 errors, 0 warnings, 0 notices**.
- Manifest facts reviewers check:
  - id `liveit-app@fastapicloud.dev`, version `1.0.20`
  - `strict_min_version`: **140.0** desktop, **142.0** Android
    (Firefox's built-in data-consent requirement for new extensions)
  - `data_collection_permissions`: **required** `browsingActivity`,
    **optional** `technicalAndInteraction` (browser family name, only sent
    when the user grants it)

### Pre-submit test

Build the Firefox package first (`bash extension/build.sh`), unzip
`frontend/public/liveit-firefox.zip` into a scratch folder, then open Firefox:
`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick the
**unzipped** folder's `manifest.json`. Do not load `extension/manifest.json`
directly — the source manifest declares a service worker, which Firefox ignores,
so the add-on would load with no background script. Browse a little and confirm
minutes and visits land on the dashboard's Browser page.

### Form values (Submit a New Add-on → Describe Add-on)

- **Name:** Liveit *(prefilled)*
- **Add-on URL:** `…/liveit` *(prefilled — keep)*
- **Summary:**
  Counts browser time and visits per site — hostnames only — and syncs them to your own Liveit dashboard.
- **Description:** the markdown block below (first 250 chars carry the pitch).
- **This add-on is experimental:** ☐ leave unchecked
- **This add-on requires payment…:** ☐ leave unchecked (free, donations only)
- **Categories (up to 3):** **Tabs**
- **Support email:** `crzyfprojects@gmail.com`
- **Support website:** `https://liveit.site`
- **License:** **All Rights Reserved** (repo ships a `LICENSE` file)
- **This add-on has a Privacy Policy:** ☑ checked →
  `https://liveit.site/privacy`
- **Notes to Reviewer:** the block below.

### Description (markdown — paste as-is)

```markdown
Liveit counts the active browser tab — minutes and visits per site — and syncs a daily
aggregate to your Liveit dashboard, next to focus sessions and your browsing history.

**What it records:** the active tab's hostname only (for example `github.com`), minutes
per site, visit counts, and session start/end times for the timeline.

**What it never records or sends:** page content, form data, cookies, credentials, or
paths and queries in tracking records. A small bridge runs only on Liveit's own pages; it
does not run on the sites you visit. Counting pauses the moment
you step away, lock the screen, or switch windows.

**Focus mode:** during an active focus session, sites outside your allow-list are blocked
until it ends. To enforce blocks the extension checks the current tab URL, and while a tab
is blocked its exact URL stays only in browser session memory so the same page can be
restored when focus ends. It is cleared as soon as the tab is released, navigates away or
closes, and is never sent to Liveit.

**Data collection (declared):** browsing activity — hostnames and time only — is required
to use the add-on. Sharing the browser name (technical data) is optional and only sent
if you grant it.

Install it and it is already connected to hosted Liveit — just browse, then open the
Browser page on your dashboard.
```

### Notes to Reviewer (paste as-is)

```
BUILD / SOURCE CODE
The uploaded file contains plain, unminified, unobfuscated source — no minification
or bundling. The build only zips the extension/ files and rewrites manifest values:
background.service_worker -> background.scripts (the MV3 form Firefox requires), and
it removes the localhost/127.0.0.1 development origins from host_permissions and
content_scripts. Those origins exist in the source tree for local testing only; the
published package talks to liveit.site. The uploaded zip IS the source
code; the repository is private, so a source archive can be provided on request
during review.

DATA COLLECTION DECLARATION (browser_specific_settings.gecko.data_collection_permissions)
- required: browsingActivity — the active tab's hostname and minutes are POSTed to
  the user's own backend at /api/ingest/browser. Tracking sends hostnames only, never
  full URLs or page content. Focus mode keeps a blocked tab's URL only in browser
  session memory to restore it when focus ends; it is never sent to the backend.
- optional: technicalAndInteraction — the browser family name ("Firefox"/"Chrome"/"Edge").
  Only transmitted when the user grants the optional consent; feature-detected via
  browser.permissions.getAll() (technicalDataGranted() in background.js).

PERMISSION JUSTIFICATION
- tabs — read the active tab's hostname to count time and visits per site (hostname only)
- storage — keep today's per-site totals locally until synced
- alarms — minute tick for counting and periodic sync
- idle — stop counting when the computer is idle or locked
- webNavigation — close the current site's session when navigation starts a new one
- host access (liveit.site) — send the aggregate to the user's own
  Liveit backend (published packages contain no localhost origins)

Privacy policy: https://liveit.site/privacy
Complaints process: https://liveit.site/complaints

TESTING THE ADD-ON
Sign-in is open: any Google account can create a free Liveit account at
https://liveit.site and the extension pairs to it automatically
while that dashboard is open. No manual token setup is needed.
Nothing in the add-on is paywalled or invite-only.
```

### Version 1.0.20 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.20 — timing and responsiveness improvements

- Rapid tab and browser events are coalesced so tracking stays prompt without a backlog of delayed updates.
- An open popup now only refreshes focus status when its cached copy is stale, reducing background network traffic and contention.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.20
No permission, host, or data-collection changes. Timing/resource fixes:
- Coalesce bursts of tab, navigation, idle and alarm events into at most one queued tracking tick (a running tick still allows one fresh follow-up).
- Throttle popup status focus refreshes to stale cached entries (15s) instead of issuing a focus-lock request every 2.5s.
- Expanded tracking tests for tick coalescing and status focus throttling.
Includes all fixes through 1.0.19.
```

### Version 1.0.19 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.19 — faster emergency stop and safer updates

- Stopping focus from the popup now lifts website blocks immediately, even when the server is slow or offline.
- Restarting the extension for an update waits while focus mode is active so blocked tabs and their return pages are preserved.
- Focus mode now also blocks view-source pages, and pairing enforces an active focus lock without waiting for a sync.
- Tightened the dashboard bridge so public pages cannot impersonate the signed-in app.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.19
No permission, host, or data-collection changes. Focus/update hardening:
- Write the inactive focus lock before the server stop request, so blocked tabs release immediately and the popup cannot hang on the network.
- Refuse manual Restart to update while a focus lock or blocked tab is active; hide the popup notice during focus.
- Map view-source:http(s) URLs to their inner URL for focus matching and blocking.
- Capture the bridge's initial page route at document_start and require both initial and current path to be inside /app for privileged commands; navigate from the public landing page to /app with a full reload.
- Start pairing sync without gating the focus lock refresh/enforcement on the upload.
- Added regression coverage for the updated flows.
Includes all fixes through 1.0.18.
```

### Version 1.0.18 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.18 — focus enforcement and reliability fixes

- Focus mode now applies to all open tabs immediately, including background tabs and restored browser sessions.
- An expired or rotated sign-in now clears the local connection cleanly so the dashboard can re-pair.
- Extension updates wait while focus blocks are active, so blocked tabs and their return URLs are not lost.
- Improved tracking accuracy across midnight and screen lock, plus more reliable domain matching for IPv6 and wildcard entries.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.18
No permission, host, or data-collection changes. Reliability and enforcement fixes:
- Enforce focus blocks across every open tab on startup, install, focus alarms and lock-state updates.
- On a 401 response, clear a matching dead token atomically and drop cached focus summaries and ephemeral resume URLs so re-pairing works.
- Defer automatic extension restarts while focus blocks or blocked tabs are active.
- Fix midnight rollover accounting, screen-lock boundaries, and domain normalization for IPv6, trailing dots and wildcard entries.
- Restrict dev-only loopback pairing to unpacked builds with declared dev host permissions while unpaired; store packages contain no dev origins.
- Expanded regression tests for blocked pages, bridge messaging and tracking.
Includes all fixes through 1.0.17.
```

### Version 1.0.17 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.17 — resume the exact page after focus mode

- When a focus block ends, blocked tabs now return to the exact page you were on — including a specific YouTube video or article — instead of only the site home page.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.17
No permission, host, or data-collection changes. Focus-mode resume fix:
- A blocked tab's exact original URL is kept only in browser session memory
  while the block is active, then used to restore that tab when focus ends,
  the site is exempted, the timer expires, or the user stops focus.
- The URL is removed as soon as the tab is released, navigates away, closes,
  or is replaced, and is never stored in persistent data or sent to the
  backend. The blocked-page URL continues to carry only the site origin.
- Added regression tests covering exact URL restore, one-time consumption,
  sender validation, and invalid-URL fallback.
Includes all fixes through 1.0.16.
```

### Version 1.0.16 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.16 — consistent focus-mode block screen

- Restricted sites now show the same focus-mode screen regardless of hostname length or how many websites are exempted.
- The blocked page renders instantly from the cached focus lock instead of briefly showing an empty exemptions list.
- Same-page navigation updates and replaced tabs are now enforced during focus mode.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.16
No permission, host, or data-collection changes. Focus-mode blocked page fix:
- Stabilized the blocked-page layout for every restricted site: the hostname
  is a single-line ellipsis in a fixed two-line heading, the allowed-sites
  list is a fixed-height scrollable slot, and card height stays identical
  across sites and exemption counts.
- Blocked pages paint the cached focus lock immediately and show honest
  loading/unavailable states instead of briefly claiming zero exemptions.
- Added enforcement for SPA history/hash updates and tab replacement so
  restricted sites cannot keep their own UI.
- Added dark/theme-color metadata and regression tests for blocked-page
  loading/cache/error states and cached focus message replies.
Includes all fixes through 1.0.15.
```

### Version 1.0.15 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.15 — simpler settings, fewer permissions

- Removed the manual server-address and device-token form from Settings. Signing in to the Liveit dashboard connects this browser automatically.
- Removed the unused optional access request for arbitrary websites, so the add-on now asks only for the Liveit origins it actually uses.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.15
Removed unnecessary connection UI and optional host permission:
- The options page no longer shows a manual server address or device token
  form; automatic dashboard pairing remains unchanged and requires no setup.
- Removed optional_host_permissions (http://*/*, https://*/*) from the
  manifest because the hosted extension never requests arbitrary sites.
- The options page still shows today's totals, auto-update preference and
  update checks; source/test coverage updated accordingly.
Includes all fixes through 1.0.14.
```

### Version 1.0.14 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.14 — clearer settings confirmation

- Saving settings without a token now keeps the "Saved without a token" confirmation visible instead of replacing it with the generic disconnected status.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.14
No permission, host, or data-collection changes. Settings page status fix:
- The options page only updates the connection status text when the token
  state actually changes, so a save confirmation is not immediately
  overwritten by the refresh that follows Save or the 3-second status poll.
- Save-without-token and save-failure messages now stay visible until the
  connection state changes or another action is taken.
Includes all fixes through 1.0.13.
```

### Version 1.0.13 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.13 — today’s total stays in sync after reinstalling

- Reinstalling or updating the extension no longer makes the popup and toolbar badge show 0 while the dashboard still has today’s earlier time.
- The popup and badge now use the account-wide total returned by the backend, so they match the website even when time was recorded before a reinstall or in another browser.
- Top sites and the active time range in the popup and settings also reflect the combined total for today.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.13
No permission, host, or data-collection changes. Sync display fix:
- POST /api/ingest/browser now returns a summary of the signed-in account's
  combined browser totals for that day across devices (total seconds, rounded
  minutes, visits, top sites, first/last session bounds).
- The extension stores that summary with the local day record and uses it for
  the popup total, visit count, top sites, active range and toolbar badge.
  The server remains the source of truth, so a fresh install or second browser
  matches the dashboard instead of showing only local time since install.
- Empty paired syncs still ask the server for the summary; no extra endpoint or
  permission is used.
Includes all fixes through 1.0.12.
```

### Version 1.0.12 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.12 — safer focus blocks and clearer sync status

- Blocked pages only link to valid http(s) origins, and release links return to the blocked site instead of an arbitrary URL.
- The dashboard bridge accepts only known commands from the same origin and re-checks a custom backend instead of caching it for the page lifetime.
- Saving a connection now reports whether the sync succeeded or found nothing new, and the dashboard link always follows the saved backend.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.12
No permission, host or data-collection changes. Correctness/security fixes:
- Blocked page: allowlist and release URLs are parsed as http(s) origins;
  malformed domains are skipped; dashboard URL falls back unless http(s).
- Bridge content script: posted replies target the page's own origin,
  incoming control messages must match the page origin, only known bridge
  commands are forwarded, and custom-backend trust is re-read from settings
  instead of cached across page lifetime.
- Options page: save/sync status distinguishes up-to-date from newly synced
  and shows sync failure reasons; dashboard link updates after save; popup
  and blocked page also validate backend protocol before building links.
Includes all fixes through 1.0.11.
```

### Version 1.0.11 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.11 — connection settings keep your edits

- Typing a server address or device token in Settings and then switching away no longer lets a background sync overwrite that draft.
- Fields you did not edit still follow the dashboard pairing automatically, and Save sends only what you changed.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.11
No permission, host or data-collection changes. Settings page correctness fix:
- External storage updates (for example automatic dashboard pairing) now
  preserve any token or server address the person has edited, even after the
  field loses focus, while untouched fields continue to update. Save still
  sends only fields that differ from the latest stored baseline.
Includes all fixes through 1.0.10.
```

### Version 1.0.10 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.10 — safer account switching and sync fixes

- Changing or pasting an account token now clears old local browsing before the new credential is saved, so records can never upload to the wrong account.
- Pairing an account resets any cached focus lock from a previous account, even offline.
- A visit that continues past midnight is counted as one open everywhere (popup and server).
- The toolbar badge always shows today, backend addresses accept only real http(s) origins, and status/focus updates no longer wait on a stalled network.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.10
No permission or host changes. Correctness/privacy fixes:
- Settings token/backend changes clear local day records and the owner marker
  before committing the new credential, with an epoch guard aborting in-flight
  flush/sync writes. Local records are tagged with account/token/backend; a
  mismatched or legacy-unverified marker self-heals by clearing before upload.
  Fresh pre-pair browsing (no prior token/owner) is preserved on first pair.
- Pairing clears the cached focus lock before refreshing so an offline failure
  cannot keep a previous account's lock active.
- Live sync payload respects countsOpen=false after a midnight continuation;
  badge reads today only; status reads cached focus without blocking; backend
  URL is parsed via URL and reduced to its http(s) origin.
- Also includes 1.0.9's logout-safe unpair path gate, blocked page self-release
  at deadline, and DST-safe session splitting.
No new data is read or transmitted.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation enforces focus mode; storage, unlimitedStorage, alarms
and idle work as before.
```

### Version 1.0.9 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.9 — privacy and focus reliability

- Signing out now always disconnects this browser from the extension, even when the dashboard navigates away at the same moment.
- A blocked page releases itself as soon as the focus block's timer ends instead of waiting up to a minute.
- A continuous visit that crosses midnight counts as one open, not two.
- Hardened local data handling when a token is pasted or changed.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.9
No permission or host changes. Small correctness/privacy fixes:
- The content-script bridge still accepts pair/sync/focus only on /app
  paths, but honours the protective unpair command from any path because
  logout fires it just before the SPA navigates off /app. Trusted origins
  are unchanged; the bridge never receives the device token.
- blocked.js releases the tab the moment its target endsAtEpochMs passes,
  matching background.js normalizeFocusLock, instead of waiting for the
  30-second poll.
- A visit continuing across midnight no longer increments opens a second
  time.
- Backend URL settings accept only http(s) origins; pasting/changing a
  token clears local day records (and the self-healing sync guard drops
  records it cannot attribute to the active account).
- Test coverage added for bridge trust/path rules and tracking edge cases;
  CI now runs every tests/*.test.js file.
No new data is read or transmitted.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation enforces focus mode; storage, unlimitedStorage, alarms
and idle work as before.
```

### Version 1.0.8 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.8 — reliability fixes

- Local browsing data stays private to the account that recorded it: signing into a different account clears old local days instead of uploading them to the new account.
- Stopping focus always releases blocked tabs, even after a session expires or the server is unreachable.
- Fixed update-ready notices staying forever after an update, sub-minute visits missing from hourly stats, startup uploads, the midnight badge, popup open/close times, allowlist release on blocked pages, and stalled response timeouts.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.8
No permission or host changes. Reliability fixes only:
- Pairing a different account clears local day records from the previous
  account; data owner is stored alongside settings.
- Sync 401/403 clearing credentials and Settings token changes now clear the
  local focus lock; emergency stop lifts the local lock even when unpaired;
  unpaired builds no longer poll the focus endpoint.
- Update-ready state is tied to the installed version and clears after the
  update is applied or when no update is pending; enabling auto-update applies
  a ready update.
- Every positive visit span is stored as a session; startup flushes the
  stored session before any sync; badge always reflects today; popup first/last
  includes the live session and parses timestamps; allowlist changes release a
  blocked page immediately; fetch timeout covers the response body.
- Options stats grid is 2x2; store packages exclude test files and README.
No new browsing data is read or sent and no new permissions are requested.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation enforces focus mode; storage, unlimitedStorage, alarms
and idle work as before.
```

### Version 1.0.7 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.7 — updates without the wait

- Liveit now checks for extension updates itself. When a new version is downloaded it saves your current time and restarts the extension so the update is active immediately.
- Turn automatic updates off in Settings to be asked first (a Restart to update button appears in the popup and Settings).
- Settings now shows your current version and has a Check for updates button.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.7
No permission or host changes. Update handling only:
- runtime.requestUpdateCheck runs on startup, after install and every
  6 hours; runtime.onUpdateAvailable marks an update ready.
- A new "Apply updates automatically" setting (default on) controls whether
  a ready update is applied immediately (after a bounded sync of stored time)
  or waits for the user's Restart to update button.
- Popup and Settings show an update-ready notice/button; Settings adds a
  Check for updates button and displays the current version.
No browsing data is read differently or sent anywhere new; no new storage
of user content (only a boolean update-ready flag).
Note: Chrome Web Store and Firefox Add-ons already deliver updates
automatically; this makes a delivered update apply without waiting for the
next browser restart.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation closes a session on navigation and enforces focus mode;
storage, alarms and idle work as before.
```

### Version 1.0.6 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.6 — accurate totals everywhere

- Time is recorded to the second, so the dashboard total, the popup total and the badge no longer drift apart when many sites are visited for short periods.
- The popup's site list now includes the visit that is currently open.
- Minutes from days spent offline are uploaded later instead of being dropped.
- Time while the screen is locked is no longer counted.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.6
No permission or host changes. Accuracy fixes only:
- Each site row now carries exact seconds alongside rounded minutes so the
  server adds sites without per-site rounding drift (older clients still work
  via the minutes fallback).
- Popup site list includes the open session; badge sums milliseconds once.
- Sleep/lock gaps: a locked machine closes the stored session at lastSeen.
- Unsynced days from the last 90 days are retried when a connection returns
  (previously only 2 days), matching the local 90-day retention.
No new data is read, stored or transmitted.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation closes a session on navigation and enforces focus mode;
storage, alarms and idle work as before.
```

### Version 1.0.5 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.5 — more accurate time tracking

- Time keeps counting while a tab is playing audio/video even if the system reports idle, and still stops when the screen is locked.
- Popup, badge and dashboard now agree on live-session time and stop crediting time while the browser was closed or asleep.
- Minutes flushed during an in-flight sync are uploaded right away instead of waiting for the next alarm or refresh.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.5
No permission or host changes. Tracking accuracy fixes only:
- popup, badge and sync share one live-session end rule (drop gaps over
  5 minutes where the worker slept);
- on browser startup a stored open session closes at its last tick, so the
  time the browser was closed is not counted;
- an OS-idle active tab that is audible (tab.audible) keeps counting until
  the screen locks;
- a sync requested while another upload is in flight runs one follow-up so
  freshly flushed minutes are sent immediately.
No new data is read, stored or transmitted.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation closes a session on navigation and enforces focus mode;
storage, alarms and idle work as before.
```

### Version 1.0.4 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.4 — automatic setup after install

- Installing or updating Liveit now connects to the dashboard automatically; no need to refresh the page by hand.
- Everything else is unchanged from 1.0.3.

Self-hosting Liveit? Set your backend URL in the add-on Settings and approve the permission prompt once.
```

Notes to Reviewer (private):

```text
CHANGE IN 1.0.4
No manifest or permission changes. On install/update the background worker
reloads already-open Liveit dashboard tabs (https://liveit.site and
https://liveit.fastapicloud.dev under /app, plus localhost dev origins in
unpacked builds) once, because Chrome does not inject a content script into
tabs that were already open when an extension is installed or updated. The
existing bridge then loads normally and pairing/sync start automatically.
No new data is read, stored or transmitted.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation closes a session on navigation and enforces focus mode;
storage, alarms and idle work as before.
```

### Version 1.0.3 — submit form text

Release Notes (public, appears on the detail page):

```text
1.0.3 — new home at liveit.site

- Liveit now works on liveit.site, the new public home. The previous address (liveit.fastapicloud.dev) keeps working.
- Focus mode is more reliable: stopping a block releases tabs immediately, and blocked pages no longer carry the original page path or query.
- Tracking stays accurate across sleep, multiple windows and midnight.
- Still hostnames only — no page content, full URLs or credentials.

Self-hosting Liveit? Set your backend URL in the add-on Settings and approve the permission prompt once.
```

1.0.2 was the permission-cleanup release: the add-on stopped requesting access
to localhost/127.0.0.1.

Notes to Reviewer (private):

```text
CHANGE IN 1.0.3
Permissions: the package now declares host access for https://liveit.site/* in
addition to https://liveit.fastapicloud.dev/*, because the app's public home
moved to liveit.site and both names serve the same deployment and database.
No other permission changed; the localhost:7180, localhost:8180, 127.0.0.1:7180
and 127.0.0.1:8180 origins stay out of the uploaded package, and the
https://*.fastapicloud.dev/* wildcard remains narrowed to the one host.
Those localhost origins remain in the source tree only so developers can load
the unpacked extension against a local backend; build.sh strips them from both
store zips and fails if any remain.

Behavior: bug fixes only, no new data collection or transmission. Focus-lock
refreshes can no longer overwrite a stop; blocked-page URLs carry only the
blocked origin (scheme + host, never path or query) for the release target;
day totals and clearing the live session are written together so a span cannot
be counted twice; a resumed visit after sleep counts as one visit; only the
focused tab triggers a flush.

EXACT BUILD STEPS (run from the root of the source archive)
1. Unzip the source archive.
2. Run: bash extension/build.sh
3. The script writes frontend/public/liveit-browser-extension.zip (Chrome) and
   frontend/public/liveit-firefox.zip (Firefox). The Firefox zip matches the
   uploaded package before AMO signing.
4. The script only transforms the manifest: background.service_worker becomes
   background.scripts for Firefox, and the localhost/127.0.0.1 origins are
   removed from host_permissions/content_scripts while
   https://*.fastapicloud.dev/* becomes https://liveit.fastapicloud.dev/* and
   https://*.liveit.site/* becomes https://liveit.site/*.
   Nothing is minified, bundled or generated.

DATA COLLECTION / PERMISSIONS (unchanged since 1.0.1)
Required browsing activity is the active tab's hostname and minutes, POSTed
only to the user's own backend at liveit.site/api/ingest/browser.
Technical data (browser family) stays optional. tabs reads the active tab's
hostname; webNavigation closes a session on navigation and enforces focus mode;
storage, alarms and idle work as before.
```

### After publish

1. The listing is public and self-updating. Share
   `https://addons.mozilla.org/firefox/addon/liveit/` — one click, stays
   installed forever.
2. Add screenshots to the listing (currently none). Use 1–3 from the Chrome
   section: the dashboard Browser page, the popup, and the options page.
   Signed-in-only pages are fine as long as no personal data is visible.
3. Later versions: bump `version` in `extension/manifest.json`, run
   `bash extension/build.sh`, upload the new zip to the same listing; users
   auto-update.
4. Watch the listing's reviews and the support inbox
   (`crzyfprojects@gmail.com`).
