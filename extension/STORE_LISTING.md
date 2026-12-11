# Store listings — Liveit

Status: **Firefox 1.0.1 is live on addons.mozilla.org**
(`https://addons.mozilla.org/firefox/addon/liveit/`, approved 2026-12-11).
Chrome/Edge remains ready to submit:

- Chrome/Edge: `frontend/public/liveit-browser-extension.zip` (served live at
  `https://liveit.fastapicloud.dev/liveit-browser-extension.zip`)
- Firefox: live at `https://addons.mozilla.org/firefox/addon/liveit/`. The
  uploaded file was built from this source tree (verified file-for-file, except
  the AMO signature files).

Rebuild both with `bash extension/build.sh` (the script is not executable by
default). Bump `version` in `extension/manifest.json` first for an update.

Chrome publishing needs a human: the store developer account belongs to a
person and costs a one-time $5; AMO is free.

---

## Chrome Web Store listing — Liveit

### What the owner does (about 10 minutes + review wait)

1. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and sign in with `crzyfprojects@gmail.com`.
2. Pay the one-time $5 developer registration if not done yet.
3. **Add new item** → upload `liveit-browser-extension.zip`.
4. Fill the listing with the text below, upload screenshots + the 128px icon
   from `extension/icons/`, set **Privacy** tab → privacy policy URL.
5. **Submit for review** (usually hours to a couple of days).

### Listing text

- **Name:** Liveit
- **Category:** Productivity
- **Language:** English
- **Short description (132 chars max):**
  Counts browser time and visits per site — hostnames only — and syncs them to your own Liveit dashboard.
- **Detailed description:**
  Liveit counts the active browser tab — minutes and visits per site — and
  syncs a daily aggregate to your Liveit dashboard, next to your phone screen
  time, focus sessions and app breakdowns.

  What it records: the active tab's hostname only (for example github.com),
  minutes per site, visit counts, and session start/end times for the timeline.

  What it never touches: page content, full URLs, paths, queries, form data,
  cookies or credentials. No content scripts run on your pages. It pauses the
  second you step away, lock the screen, or switch windows.

  Install it and it is already connected to hosted Liveit — just browse, then
  open the Browser page on your dashboard.

- **Website:** https://liveit.fastapicloud.dev
- **Privacy policy:** https://liveit.fastapicloud.dev/privacy
- **Support email:** crzyfprojects@gmail.com

### Permission justification (for the review form)

- `tabs` — read the active tab's hostname so time and visits can be counted
  per site. Only the hostname is stored; full URLs are never read.
- `storage` — keep today's per-site totals in the browser until synced.
- `alarms` — wake once a minute to count; periodic sync.
- `idle` — stop counting when the computer is idle or locked.
- `webNavigation` — close the current site's session when navigation starts a
  new one, so the next site's time is attributed correctly.
- Host access (`*.fastapicloud.dev`, localhost) — POST the daily aggregate to
  the user's own Liveit backend.
- Optional host access (`http://*/*`, `https://*/*`) — reserved for a
  user-configured custom backend URL; never requested by default.

### Screenshots (1280×800 or 640×400, at least 1)

1. The Liveit Browser page with per-site minutes and visits.
2. The extension popup showing today's total, visits and top sites.
3. The extension options page showing the connected backend.

### After the first publish

Later updates: bump `version` in `extension/manifest.json`, run
`bash extension/build.sh`, upload the new zip to the same store item.

---

## Firefox Add-ons (addons.mozilla.org) — **live**

Published as **Liveit 1.0.1** at
`https://addons.mozilla.org/firefox/addon/liveit/` (approved 2026-12-11).

### Build and validation (done)

- Build: `bash extension/build.sh` → `frontend/public/liveit-firefox.zip`
  (same source as Chrome, but `background.scripts` instead of the
  `service_worker` manifest Firefox requires).
- Validation: `npx addons-linter frontend/public/liveit-firefox.zip` →
  **0 errors, 0 warnings, 0 notices**.
- Manifest facts reviewers check:
  - id `liveit-app@fastapicloud.dev`, version `1.0.1`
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
- **Support website:** `https://liveit.fastapicloud.dev`
- **License:** **All Rights Reserved** (repo ships a `LICENSE` file)
- **This add-on has a Privacy Policy:** ☑ checked →
  `https://liveit.fastapicloud.dev/privacy`
- **Notes to Reviewer:** the block below.

### Description (markdown — paste as-is)

```markdown
Liveit counts the active browser tab — minutes and visits per site — and syncs a daily
aggregate to your Liveit dashboard, next to your phone screen time, focus sessions and
app breakdowns.

**What it records:** the active tab's hostname only (for example `github.com`), minutes
per site, visit counts, and session start/end times for the timeline.

**What it never touches:** page content, full URLs, paths, queries, form data, cookies or
credentials. No content scripts run on the pages you visit. Counting pauses the moment
you step away, lock the screen, or switch windows.

**Focus mode:** during an active focus session, sites outside your allow-list are blocked
until it ends.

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
or bundling. The build only zips the extension/ files and rewrites one manifest key:
background.service_worker -> background.scripts (the MV3 form Firefox requires). The
uploaded zip IS the source code; the repository is private, so a source archive can
be provided on request during review.

DATA COLLECTION DECLARATION (browser_specific_settings.gecko.data_collection_permissions)
- required: browsingActivity — the active tab's hostname and minutes are POSTed to
  the user's own backend at /api/ingest/browser. Hostnames only, never full URLs or
  page content.
- optional: technicalAndInteraction — the browser family name ("Firefox"/"Chrome"/"Edge").
  Only transmitted when the user grants the optional consent; feature-detected via
  browser.permissions.getAll() (technicalDataGranted() in background.js).

PERMISSION JUSTIFICATION
- tabs — read the active tab's hostname to count time and visits per site (hostname only)
- storage — keep today's per-site totals locally until synced
- alarms — minute tick for counting and periodic sync
- idle — stop counting when the computer is idle or locked
- webNavigation — close the current site's session when navigation starts a new one
- host access (*.fastapicloud.dev, localhost) — send the aggregate to the user's own
  Liveit backend
- optional host permissions (http://*/*, https://*/*) — reserved for a user-configured
  custom backend URL; not requested by default

Privacy policy: https://liveit.fastapicloud.dev/privacy
Complaints process: https://liveit.fastapicloud.dev/complaints

TESTING THE ADD-ON
Sign-in is open: any Google account can create a free Liveit account at
https://liveit.fastapicloud.dev and the extension pairs to it automatically
while that dashboard is open. If automatic pairing is unavailable, the
extension Settings page accepts a device token minted from
Settings -> Device connection on the dashboard. Nothing in the add-on is
paywalled or invite-only.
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
