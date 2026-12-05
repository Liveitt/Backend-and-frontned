---
version: alpha
name: Liveit
description: Single-user time-and-focus dashboard. Warm ink and bone, editorial serif titles, one green signal reserved for the focus heatmap. Quiet, living, not glossy.
---

# Liveit — Design

## Overview

Liveit makes one person's attention visible. The interface is warm, matte
ink — bone editorial serif titles, warm gray text, plain 1px borders, no
gloss. A fine grain and a breathing brand dot keep it feeling alive without
decoration. A public landing
asks for Google sign-in; the app itself lives behind it. Color is withheld for one
signal: the focus heatmap on Home, whose green blocks encode how much of each
day (or hour) belonged to the person. A fixed left sidebar navigates five app
surfaces:
Home, Your day, Activity, Focus and Settings, with a setup page for tracking
permissions and a dedicated analysis screen per app.

## Colors

```yaml
colors:
  background: "#171512"
  surface: "#1e1c18"
  surface-raised: "#26231f"
  text-primary: "#e9e3d9"
  text-secondary: "#aaa294"
  text-tertiary: "#8a8275"
  text-quaternary: "#6f685d"
  border-subtle: "#2a2621"
  border-strong: "#322d27"
  accent: "#efe8dc"
  accent-bright: "#f5efe5"
  accent-deep: "#4a433a"
```

- `background` is the app canvas; `surface` is the raised card fill over it.
- Text is a four-step warm gray ramp; never use a color outside this ramp for text.
- `accent` (bone) marks the active nav item, primary action and data fills.
- Green is a **separate, fixed ramp** used only by the Home heatmap:
  `#0a2313`, `#0e351a`, `#135024`, `#1a7333`, `#22a144`, `#30d158`. Do not use it
  for buttons, pills, rings, bars, status or navigation anywhere else.
- Surfaces are opaque and flat. Cards use a 1px border and a background step;
  no gradients, shadows, glows or glass.

## Typography

```yaml
typography:
  sans:
    fontFamily: "'IBM Plex Sans', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
  display:
    fontFamily: "'IBM Plex Serif', 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
    fontSize: "clamp(46px, 5.4vw, 68px)"
    lineHeight: "1"
    fontWeight: 400
    letterSpacing: "-0.02em"
  mono:
    fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
  headline:
    fontSize: "15px"
    lineHeight: "1.4"
    fontWeight: 600
  body:
    fontSize: "14.5px"
    lineHeight: "1.55"
    fontWeight: 400
  caption:
    fontSize: "12px"
    lineHeight: "1.45"
    fontWeight: 400
  data:
    fontSize: "clamp(23px, 2.85vw, 33px)"
    lineHeight: "1"
    fontWeight: 600
```

- Data (metrics, counts, durations) is always tabular-nums so columns do not jitter.
- Headings are balanced (`text-wrap: balance`), body and paragraphs pretty.
- Page titles use IBM Plex Serif; interface text uses IBM Plex Sans. IBM Plex Mono is a
  small accent for eyebrows, timestamps, code and chart ticks — never for body copy.
- The serif and sans are one superfamily (IBM Plex), so headings, interface
  text and mono accents share the same design DNA instead of clashing.

## Shapes

```yaml
rounded:
  base: 18px
  small: 12px
```

- Cards and panels use `rounded.base`; controls, pills and inputs use smaller radii.
- Cards are flat: a 1px border, no inner highlight, no shadow.

## Layout

- Fixed left sidebar (248px) that collapses to a 76px icon rail; below 900px it
  collapses to a bottom tab bar. No status chip, no extra chrome.
- Content is a single centered column, max-width `1180px`.
- Two-column grids collapse to one below 1000px.
- Fixed elements respect `env(safe-area-inset-*)`; the root uses `min-height: 100dvh`.

## Elevation & Depth

- Depth is carried by a 1px border and background-step difference only. No shadows,
  inner highlights, gradients or glass on resting surfaces.
- Popovers (tooltips, toasts) are flat panels with a plain border.

## Components

- **Sidebar** — left rail; the active item is a spring-moved flat gray pill. The footer
  collapses the rail to a 76px icon rail and back; the choice is remembered in local storage.
- **Landing** — a public product page: editorial hero with Google sign-in, a real
  dashboard showcase with floating heatmap and timeline details, an interactive
  six-screen interface tour, a closer-look bento for the focus map, average day,
  visit timeline, focus timer and Android tracker, an architecture flow, the
  privacy and permissions model, an FAQ and a final call to action. The layout is
  editorial and rule-led; the only soft cards are the interface details. Links
  into the read-only `/demo` workspace appear in the nav and under the hero.
- **Live demo** — a public, read-only workspace at `/demo`. It mirrors the
  Overview, Insights, Activity and Browser screens with fixed sample data, uses
  the same matte cards, heatmap, rings and charts as the signed-in app, and
  points back to Google sign-in without creating an account.
- **Focus** — timer plus a history panel: total focus time, completed blocks,
  average and longest block, goal days, current/best streak, daily bars, method
  breakdown, peak hour/weekday and recent completed blocks.
- **Settings** — account, focus allowlist, tracking switches, editable focus
  goal and screen budget, configurable late-night window and week start, device
  sync interval and overlay bubble, full JSON export, and legal links.
- **Legal pages** — public privacy, terms, cookie, data-deletion, accessibility and
  contact pages outside the app shell, with the brand, a back link and the same
  legal footer. They use the editorial serif title and plain prose sections; no
  decorative cards.
- **Cookie notice** — a flat bottom-right panel explaining the two essential
  sign-in cookies and linking to the cookie and privacy pages. Dismissal is kept
  in local storage; it is hidden on the cookie policy page itself.
- **Account** — the Settings account card shows the Google avatar, name and email
  with a sign-out action.
- **Card** — `#1e1c18` panel, 1px `#322d27` border, 18px radius, flat matte
  surface with no shadow.
- **Segmented** — single-select group (`role="group"`, `aria-pressed`); the active
  thumb is a `layoutId` spring animation.
- **Heatmap** (Home) — defaults to the current month plus the previous three,
  laid out as four month blocks. A `>` control expands it to the full 12-month
  year and `<` returns to four months. Month (one large calendar) and Week
  (7 day columns × 24 hour rows) views remain available. Green cells encode
  focus minutes; hover reveals exact values and clicking any cell opens that
  day's report; a visually-hidden table carries the data.
- **Insights** (Home) — a dedicated period-over-period page. A focus-score ring
  sits beside six comparison cards (phone, focus, reels, opens, other screen and
  late-night time), followed by automatic “what stands out” notes, a daily
  current-vs-previous chart, app and category movers, late-night hour and app
  detail, and habit signals for streaks, budget days and first/last open. The
  7D/14D/30D control changes both the current and previous windows.
- **Pattern grid** — a shared weekday × hour block used by Home, Insights,
  Average usage, Activity, app analysis and Browser site analysis. Neutral bone
  cells encode average minutes, with weekday/weekend averages, consistency,
  peak/quiet hours, active streak, visit gaps, late-window totals and budget or
  goal days beside it.
- **Day report** — a flat modal opened from a heatmap cell: phone/focus/other
  screen split, focus app minutes, reels, opens, an hourly bar chart, the day's
  app rows with focus tags, category totals, and recent sessions.
- **Activity table** — today's phone and focus-app totals, plus time, opens,
  clicks, reels, last closed and average session per app; focus apps are tagged.
  Selecting a row opens that app's own analysis screen. An "Overall usage"
  section with plain-language chart notes and a "By category" breakdown follow
  for the same range.
- **Average day** — a new Home section: on-screen time out of 24 hours, focus
  apps / other screen / off screen split, average first open and last close,
  peak hour, sessions and apps per day, a stacked 24-hour chart, top apps and
  category averages, with 7D/30D/90D ranges and a link to the full report.
- **Your day (report)** — an "out of 24 hours" hero split into focus apps,
  other screen and off screen; average first open, last close, sessions and
  apps per day; a stacked 24-hour activity chart; a short plain-language
  summary; average daily time per app (focus apps tagged); category totals;
  reels/opens habit cards; and day-by-day plus weekday charts. All figures are
  per tracked day, not per calendar day.
- **App analysis** — a hero daily average with a previous-period trend and a
  sparkline, a "how to read" glossary (time, opens, visits), a number grid,
  a selected-day app-lane timeline with exact open→close times, an interactive
  Time / Opens / Both chart with open/close in the tooltip, hourly opens, hourly
  time, weekday bars, session-length bars, and a recent visit list. The same
  block serves the per-app screen and the overall Activity section.
- **Browser** — laptop browser time from the Chrome/Edge extension: a site hero,
  a selected-day site-lane timeline, hourly/weekday/visit-length charts and recent
  visits. It records hostnames only and stays separate from phone app usage.
- **Setup / permissions** — an empty workspace shows a permission prompt instead
  of placeholder data. The setup page lists the phone-side permission steps, a
  "check for data" action, and what is deliberately left out.
- **Charts** — monochrome bar, line, donut and composed charts. Green appears only
  in the heatmap.
- **Donut** — "Where the time went" renders app share as a circular dial with a
  gray slice ramp and a bar/donut toggle.
- **Focus timer** — flat white ring, Pomodoro / 52-17 / deep work / sprint modes,
  a working timer that logs completed blocks. While it runs, the phone-side focus
  lock blocks every app not allowed in Settings; a quiet status row shows the lock
  and links to the allowlist.
- **Settings** — the Google account card with sign-out, tracking switches for
  app time, opens, touches and reels, and a multi-select allowlist of apps that
  survive focus mode.
- **Living details** — warm ink and bone, a fine film grain, a breathing brand dot,
  count-up numbers, charts that draw in, heatmap months that bloom, a pulsing
  “today” cell and a donut slice that lifts on hover.
- **Ring / meter** — progress fills animate with `scaleX` / `strokeDashoffset`, never width.
- **Lists** — usage, sessions, techniques and app lists use semantic `ul`/`ol`
  where they are lists.

## Do's and Don'ts

### Do

- Animate only `transform` and `opacity`; use `scaleX` (transform-origin left) for fills.
- Use native `button`, `a`, `input`, `textarea`, `ul`/`ol` before adding ARIA.
- Give every icon-only control an `aria-label`, every field a label, and `aria-pressed`
  for toggle state.
- Honor `prefers-reduced-motion` (via `MotionConfig` and a CSS fallback).
- Keep interaction feedback under ~200ms; page entrances may be slower but stay brief.
- Keep the whole interface matte warm ink and bone; green appears only in the heatmap.
- Give each page one or two living details: a breathing dot, a chart that draws,
  a heatmap that blooms, a number that counts.
- Use the editorial serif for page titles only; keep data and labels sans.
- Keep hover motion to 1–2px; it should feel like breathing, not bouncing.

### Don't

- Don't animate `width`, `height`, `top`, `left`, margin or padding (animate transform).
- Don't animate `backdrop-filter`, large `filter` blurs, or full-surface filters.
- Don't use green for anything except heatmap cells and their legend.
- Don't use decorative gradients, shadows, inset highlights, glows or glass on
  surfaces. The only exceptions are the neutral loading shimmer and the focus ring.
- Don't add looping motion to large surfaces; keep pulses small and slow.
- Don't use the serif for labels, buttons or numbers.
- Don't introduce new colors beyond the tokens above.
- Don't rely on color alone; pair the heatmap with text and the hidden data table.
- Don't build keyboard/focus behavior by hand — use native controls and visible focus.
