# Chrome Web Store listing — Liveit

Status: package ready (`frontend/public/liveit-browser-extension.zip`, served
live at `https://liveit.fastapicloud.dev/liveit-browser-extension.zip`).
Publishing itself needs a human: a Chrome Web Store developer account belongs
to a person, costs a one-time $5, and Google reviews the first upload.

## What the owner does (about 10 minutes + review wait)

1. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and sign in with the publisher Gmail.
2. Pay the one-time $5 developer registration if not done yet.
3. **Add new item** → upload `liveit-browser-extension.zip`.
4. Fill the listing with the text below, upload screenshots + the 128px icon
   from `extension/icons/`, set **Privacy** tab → privacy policy URL.
5. **Submit for review** (usually hours to a couple of days).

## Listing text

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
- **Support email:** publisher Gmail goes here.

## Permission justification (for the review form)

- `tabs` — read the active tab's hostname so time and visits can be counted
  per site. Only the hostname is stored; full URLs are never read.
- `storage` — keep today's per-site totals in the browser until synced.
- `alarms` — wake once a minute to count; sync every five minutes.
- `idle` — stop counting when the computer is idle or locked.
- Host access (`*.fastapicloud.dev`, localhost) — POST the daily aggregate to
  the user's own Liveit backend.

## Screenshots (1280×800 or 640×400, at least 1)

1. The Liveit Browser page with per-site minutes and visits.
2. The extension popup showing today's total, visits and top sites.
3. The extension options page showing the connected backend.

## After the first publish

Later updates can be pushed from this repo: bump `version` in
`extension/manifest.json`, rebuild the zip (see `extension/README.md`),
upload the new zip to the same store item.

---

## Firefox store (addons.mozilla.org) — free

No fee. Upload the **Firefox build** (`liveit-firefox.zip` — same code, but
with the `background.scripts` manifest Firefox requires instead of the
service-worker one) from the dashboard or build it with `./extension/build.sh`.

1. Test first: in Firefox open `about:debugging#/runtime/this-firefox` →
   **Load Temporary Add-on** → pick `manifest.json`. Browse a little and
   confirm minutes and visits land on the dashboard's Browser page.
2. Go to https://addons.mozilla.org/developers/ and sign in (free Firefox
   account). Click **Submit an Add-on**.
3. Distribution: choose **On this site** (public listing, permanent installs,
   auto-updates) → Continue.
4. Upload `liveit-browser-extension.zip` (download it from
   `https://liveit.fastapicloud.dev/liveit-browser-extension.zip` so it is
   the exact reviewed build). Wait for validation → Continue.
5. Version: confirm `0.3.0`. Release notes optional.
6. Listing: name **Liveit**, category **Other**, tags like
   `time-tracking`, `productivity`. Paste the summary/description from the
   Chrome section above.
7. Links: homepage `https://liveit.fastapicloud.dev`, privacy policy
   `https://liveit.fastapicloud.dev/privacy` (required — the add-on records
   hostnames).
8. License: keep the default. Screenshots: 1–3 (dashboard Browser page,
   popup, options).
9. Submit. Automated checks run first; the `tabs` permission usually triggers
   a human review too, so allow days to ~2 weeks. Approval arrives by email.
10. Share the `addons.mozilla.org/firefox/addon/liveit/` link — one click,
    stays installed forever. Later versions: upload a new zip with a bumped
    `version` to the same listing; users auto-update.
