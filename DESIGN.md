---
version: alpha
name: Liveit
description: Single-user time-and-focus dashboard. Near-black and gray surface, one green signal reserved for the focus heatmap, Apple-inspired hierarchy, data-dense but calm.
---

# Liveit — Design

## Overview

Liveit makes one person's attention visible. The interface is monochrome —
near-black surfaces, gray text, white headings, subtle borders — like a quiet
terminal. Color is withheld for two related signals: the focus heatmap, whose
green cells encode how much of each day (or hour) belonged to the person, and
the green focus line in the focus-vs-screen-time chart. A fixed left sidebar
navigates six surfaces: Home, Activity, Today, Community, Settings and Devices.

## Colors

```yaml
colors:
  background: "#050506"
  surface: "#0a0a0c"
  surface-overlay: "rgba(255, 255, 255, 0.045)"
  text-primary: "#f5f5f7"
  text-secondary: "#a0a0a8"
  text-tertiary: "#8a8a90"
  text-quaternary: "#6e6e73"
  border-subtle: "rgba(255, 255, 255, 0.075)"
  border-strong: "rgba(255, 255, 255, 0.13)"
  accent: "#ececef"
  accent-bright: "#ffffff"
  accent-deep: "#3f3f43"
```

- `background` is the app canvas; `surface` is the raised card fill over it.
- Text is a four-step gray ramp; never use a color outside this ramp for text.
- `accent` (near-white) marks the active nav item, primary action and data fills.
- Green is a **separate, fixed ramp** used only by the heatmap and the focus line
  in the focus-vs-screen-time chart: `#0a2313`, `#0e351a`, `#135024`, `#1a7333`,
  `#22a144`, `#30d158`. Do not use it for buttons, pills, rings, bars, status or
  navigation anywhere else.
- Surfaces are translucent (glass) but every token reads on top of both
  `background` and `surface`.

## Typography

```yaml
typography:
  sans:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', Inter, 'Segoe UI', Roboto, sans-serif"
  display:
    fontSize: "clamp(38px, 5vw, 54px)"
    lineHeight: "1.01"
    fontWeight: 600
    letterSpacing: "-0.045em"
  headline:
    fontSize: "14.5px"
    lineHeight: "1.4"
    fontWeight: 600
  body:
    fontSize: "14px"
    lineHeight: "1.45"
    fontWeight: 400
  caption:
    fontSize: "11.5px"
    lineHeight: "1.4"
    fontWeight: 400
  data:
    fontSize: "clamp(23px, 2.85vw, 33px)"
    lineHeight: "1"
    fontWeight: 600
```

- Data (metrics, counts, durations) is always tabular-nums so columns do not jitter.
- Headings are balanced (`text-wrap: balance`), body and paragraphs pretty.
- Tight tracking on `display` is intentional Apple-style; do not tighten body copy.

## Shapes

```yaml
rounded:
  base: 26px
  small: 16px
```

- Cards and panels use `rounded.base`; controls, pills and inputs use `rounded.small`
  or the smaller radii already in place.
- Cards carry a 1px `border-subtle` and an inset top highlight for depth.

## Layout

- Fixed left sidebar (248px) with six nav items, brand at top, status at bottom.
  Below 900px it collapses to a bottom tab bar.
- Content is a single centered column, max-width `1180px`.
- Two-column grids collapse to one below 1000px (or 900px for device/settings).
- Fixed elements respect `env(safe-area-inset-*)`; the root uses `min-height: 100dvh`.

## Elevation & Depth

- Depth comes from a 1px border + inset highlight + a long, soft drop shadow, not
  multi-step shadow scales.
- `backdrop-filter: blur()` is allowed on the sidebar, cards, tooltips and toasts.
  It is never animated.

## Components

- **Sidebar** — left rail; the active item is a spring-moved white pill.
- **Card** — glass panel: `surface-overlay` gradient, 1px `border-subtle`, 26px radius.
- **Segmented** — single-select group (`role="group"`, `aria-pressed`); the active
  thumb is a `layoutId` spring animation.
- **Heatmap** — GitHub / LeetCode calendar: weeks on the x-axis with month
  labels above, weekdays on the y-axis; the week view keeps hours on the x-axis
  and days on the y-axis. Green cells encode focus minutes; hover reveals exact
  values; a visually-hidden table carries the data. The Home heatmap collapses
  to its header and keeps its summary stats below the grid, never beside it.
- **Charts** — monochrome area and bar charts; focus is near-white, screen is gray.
- **Donut** — "Where the time went" renders app share as a circular dial with a
  gray slice ramp and a bar/donut toggle.
- **Ring / meter** — progress fills animate with `scaleX` / `strokeDashoffset`, never width.
- **Lists** — goal, app, signal, usage, takeaway and leaderboard lists are semantic
  `ul`/`ol` with `li`.

## Do's and Don'ts

### Do

- Animate only `transform` and `opacity`; use `scaleX` (transform-origin left) for fills.
- Use native `button`, `a`, `input`, `textarea`, `ul`/`ol` before adding ARIA.
- Give every icon-only control an `aria-label`, every field a label, and `aria-pressed`
  for toggle state.
- Honor `prefers-reduced-motion` (via `MotionConfig` and a CSS fallback).
- Keep interaction feedback under ~200ms; page entrances may be slower but stay brief.
- Keep the whole interface black and gray; green appears only in the heatmap and
  the focus line of the focus-vs-screen-time chart.

### Don't

- Don't animate `width`, `height`, `top`, `left`, margin or padding (animate transform).
- Don't animate `backdrop-filter`, large `filter` blurs, or full-surface filters.
- Don't use green for anything except heatmap cells, their legend, and the focus line.
- Don't introduce gradients, glows, or new colors beyond the tokens above.
- Don't rely on color alone; pair the heatmap with text and the hidden data table.
- Don't build keyboard/focus behavior by hand — use native controls and visible focus.
