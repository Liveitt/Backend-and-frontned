---
version: alpha
name: Liveit
description: Single-user time-and-focus dashboard. Neutral matte graphite, off-white serif titles, one green signal reserved for the focus heatmap. Quiet, living, not glossy.
---

# Liveit — Design

## Overview

Liveit makes one person's attention visible. The interface is neutral, matte
graphite — off-white editorial serif titles, gray text, plain 1px borders, no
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
  background: "#1b1b1b"
  surface: "#222222"
  surface-raised: "#2a2a2a"
  text-primary: "#e8e8e8"
  text-secondary: "#adadad"
  text-tertiary: "#949494"
  text-quaternary: "#777777"
  border-subtle: "#333333"
  border-strong: "#3d3d3d"
  accent: "#ededed"
  accent-bright: "#f4f4f4"
  accent-deep: "#4a4a4a"
```

- `background` is the app canvas; `surface` is the raised card fill over it.
- Text is a four-step neutral gray ramp; never use a color outside this ramp for text.
- `accent` (near-white) marks the active nav item, primary action and data fills.
- Green is a **separate, fixed ramp** used by the Home heatmap and a single small
  rule on the public landing:
  `#0a2313`, `#0e351a`, `#135024`, `#1a7333`, `#22a144`, `#30d158`. Do not use it
  for buttons, pills, rings, bars, status or navigation anywhere else.
- Surfaces are opaque and flat. No decorative gradients, inset highlights, glows or
  backdrop blur on cards, controls or chrome.

## Typography

```yaml
typography:
  sans:
    fontFamily: "'IBM Plex Sans', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
  display:
    fontFamily: "'Newsreader', 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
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
- Page titles use Newsreader; interface text uses IBM Plex Sans. IBM Plex Mono is a
  small accent for eyebrows, timestamps, code and chart ticks — never for body copy.
- Newsreader's optical sizing is enabled on display type so the large sizes keep
  their editorial contrast instead of looking like scaled-up body text.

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
- **Landing** — a short public page in plain language. Serif opening with Google
  sign-in, then compact prose for About, setup, focus mode, privacy, questions and
  access. Text, hairline rules and whitespace only: no preview mockups, counters,
  feature tiles or invented claims. One small green rule marks the About section;
  the rest stays gray.
- **Legal pages** — public privacy, terms, cookie, data-deletion, accessibility and
  contact pages outside the app shell, with the brand, a back link and the same
  legal footer. They use the editorial serif title and plain prose sections; no
  decorative cards.
- **Cookie notice** — a flat bottom-right panel explaining the two essential
  sign-in cookies and linking to the cookie and privacy pages. Dismissal is kept
  in local storage; it is hidden on the cookie policy page itself.
- **Account** — the Settings account card shows the Google avatar, name and email
  with a sign-out action.
- **Card** — flat `#0a0a0b` panel, 1px `#1b1b1e` border, 18px radius.
- **Segmented** — single-select group (`role="group"`, `aria-pressed`); the active
  thumb is a `layoutId` spring animation.
- **Heatmap** (Home) — defaults to the current month plus the previous three,
  laid out as four month blocks. A `>` control expands it to the full 12-month
  year and `<` returns to four months. Month (one large calendar) and Week
  (7 day columns × 24 hour rows) views remain available. Green cells encode
  focus minutes; hover reveals exact values and clicking any cell opens that
  day's report; a visually-hidden table carries the data.
- **Day report** — a flat modal opened from a heatmap cell: phone/focus/other
  screen split, focus app minutes, reels, opens, an hourly bar chart, the day's
  app rows with focus tags, category totals, and recent sessions.
- **Activity table** — today's phone and focus-app totals, plus time, opens,
  clicks, reels, last closed and average session per app; focus apps are tagged.
  Selecting a row opens that app's own analysis screen. An "Overall usage"
  section and a "By category" breakdown follow for the same range.
- **Your day (report)** — an "out of 24 hours" hero split into focus apps,
  other screen and off screen; a 24-hour activity chart; a short plain-language
  summary; average daily time per app (focus apps tagged); category totals;
  reels/opens habit cards; and day-by-day plus weekday charts. All figures are
  per tracked day, not per calendar day.
- **App analysis** — daily time/opens composed chart, hourly opens, hourly time,
  weekday bars, session-length bars and a recent open→close list. The same block
  serves the per-app screen and the overall Activity section.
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
- **Living details** — graphite, a fine film grain, a breathing brand dot,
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
- Keep the whole interface matte graphite and gray; green is reserved for the focus
  heatmap and one small rule on the public landing.
- Give each page one or two living details: a breathing dot, a chart that draws,
  a heatmap that blooms, a number that counts.
- Use the editorial serif for page titles only; keep data and labels sans.
- Keep hover motion to 1–2px; it should feel like breathing, not bouncing.

### Don't

- Don't animate `width`, `height`, `top`, `left`, margin or padding (animate transform).
- Don't animate `backdrop-filter`, large `filter` blurs, or full-surface filters.
- Don't use green for anything except heatmap cells and their legend.
- Don't use decorative gradients, inset highlights, glows or glass on surfaces. The only
  exceptions are the neutral loading shimmer and the progress fill.
- Don't add looping motion to large surfaces; keep pulses small and slow.
- Don't use the serif for labels, buttons or numbers.
- Don't introduce new colors beyond the tokens above.
- Don't rely on color alone; pair the heatmap with text and the hidden data table.
- Don't build keyboard/focus behavior by hand — use native controls and visible focus.
