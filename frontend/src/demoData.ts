import type {
  HeatCell,
  Heatmap,
  InsightApp,
  InsightCategory,
  InsightDay,
  InsightSummary,
  InsightsResponse,
  PatternMetrics,
} from "./types";

function iso(day: Date): string {
  return day.toLocaleDateString("en-CA");
}

function short(day: Date): string {
  return day.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function pct(current: number, previous: number): number | null {
  if (previous <= 0) return current <= 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 100);
}

const now = new Date();
export const DEMO_TODAY = new Date(
  now.getFullYear(),
  now.getMonth(),
  now.getDate(),
);

function demoCell(day: Date, index: number, today: Date): HeatCell {
  const future = day.getTime() > today.getTime();
  const weekend = day.getDay() === 0 || day.getDay() === 6;
  const wave = (index * 37 + day.getDate() * 11) % 88;
  const value = future
    ? 0
    : Math.max(
        18,
        Math.round((weekend ? 92 : 132) + wave - 38 + (index % 4) * 12),
      );
  const level = value <= 0 ? 0 : Math.min(6, 1 + Math.floor(value / 30));
  return {
    date: iso(day),
    value,
    screen: 0,
    opens: 0,
    level,
    future,
  };
}

function buildHeatmap(): Heatmap {
  const today = DEMO_TODAY;
  const first = new Date(today.getFullYear(), today.getMonth() - 3, 1);
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const days: HeatCell[] = [];
  let index = 0;
  for (
    let cursor = new Date(first);
    cursor <= last;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    days.push(demoCell(cursor, index, today));
    index += 1;
  }
  return {
    mode: "four",
    label: `${first.toLocaleDateString("en-US", { month: "short" })} – ${last.toLocaleDateString("en-US", { month: "short", year: "numeric" })}`,
    unit: "day",
    days,
    hours: [],
    total_minutes: days.reduce((sum, day) => sum + day.value, 0),
    start: iso(first),
    end: iso(last),
  };
}

const HEATMAP = buildHeatmap();

const CURRENT_PHONE = [198, 172, 226, 205, 238, 214, 189];
const PREVIOUS_PHONE = [187, 181, 211, 214, 214, 196, 213];
const CURRENT_FOCUS = [72, 55, 96, 85, 104, 88, 62];
const PREVIOUS_FOCUS = [68, 54, 88, 80, 94, 81, 64];
const CURRENT_REELS = [31, 18, 48, 24, 55, 36, 22];
const PREVIOUS_REELS = [28, 21, 41, 30, 47, 33, 25];
const CURRENT_OPENS = [33, 28, 41, 36, 44, 39, 31];
const PREVIOUS_OPENS = [35, 30, 38, 39, 40, 36, 34];
const CURRENT_LATE = [18, 0, 42, 0, 55, 35, 12];
const PREVIOUS_LATE = [30, 0, 22, 0, 36, 18, 10];

const CURRENT_APPS = [
  { package: "com.instagram.android", app_name: "Instagram", category: "Social", minutes: 494, previous: 385, opens: 77, previousOpens: 62, reels: 164, focus: false },
  { package: "com.google.android.youtube", app_name: "YouTube", category: "Entertainment", minutes: 342, previous: 410, opens: 45, previousOpens: 57, reels: 70, focus: false },
  { package: "com.whatsapp", app_name: "WhatsApp", category: "Social", minutes: 236, previous: 248, opens: 62, previousOpens: 68, reels: 0, focus: false },
  { package: "com.android.chrome", app_name: "Chrome", category: "Productivity", minutes: 168, previous: 161, opens: 38, previousOpens: 36, reels: 0, focus: true },
  { package: "com.github.android", app_name: "GitHub", category: "Work", minutes: 132, previous: 128, opens: 21, previousOpens: 25, reels: 0, focus: true },
  { package: "com.spotify.music", app_name: "Spotify", category: "Entertainment", minutes: 70, previous: 20, opens: 9, previousOpens: 4, reels: 0, focus: false },
];

const DAYS = 7;
const CURRENT_TOTAL = CURRENT_PHONE.reduce((sum, value) => sum + value, 0);
const PREVIOUS_TOTAL = PREVIOUS_PHONE.reduce((sum, value) => sum + value, 0);
const CURRENT_FOCUS_TOTAL = CURRENT_FOCUS.reduce((sum, value) => sum + value, 0);
const PREVIOUS_FOCUS_TOTAL = PREVIOUS_FOCUS.reduce((sum, value) => sum + value, 0);
const CURRENT_REELS_TOTAL = CURRENT_REELS.reduce((sum, value) => sum + value, 0);
const PREVIOUS_REELS_TOTAL = PREVIOUS_REELS.reduce((sum, value) => sum + value, 0);
const CURRENT_OPENS_TOTAL = CURRENT_OPENS.reduce((sum, value) => sum + value, 0);
const PREVIOUS_OPENS_TOTAL = PREVIOUS_OPENS.reduce((sum, value) => sum + value, 0);
const CURRENT_LATE_TOTAL = CURRENT_LATE.reduce((sum, value) => sum + value, 0);
const PREVIOUS_LATE_TOTAL = PREVIOUS_LATE.reduce((sum, value) => sum + value, 0);

const daily: InsightDay[] = Array.from({ length: DAYS }, (_, index) => {
  const currentDay = new Date(DEMO_TODAY);
  currentDay.setDate(currentDay.getDate() - (DAYS - 1 - index));
  const previousDay = new Date(currentDay);
  previousDay.setDate(previousDay.getDate() - DAYS);
  return {
    date: iso(currentDay),
    previous_date: iso(previousDay),
    label: short(currentDay),
    previous_label: short(previousDay),
    phone: CURRENT_PHONE[index],
    previous_phone: PREVIOUS_PHONE[index],
    focus: CURRENT_FOCUS[index],
    previous_focus: PREVIOUS_FOCUS[index],
    reels: CURRENT_REELS[index],
    previous_reels: PREVIOUS_REELS[index],
    opens: CURRENT_OPENS[index],
    previous_opens: PREVIOUS_OPENS[index],
    late_night: CURRENT_LATE[index],
  };
});

const apps: InsightApp[] = CURRENT_APPS.map((app) => ({
  package: app.package,
  app_name: app.app_name,
  category: app.category,
  focus: app.focus,
  minutes: app.minutes,
  previous_minutes: app.previous,
  delta_minutes: app.minutes - app.previous,
  delta_pct: pct(app.minutes, app.previous),
  daily_avg_minutes: Math.round(app.minutes / DAYS),
  previous_daily_avg_minutes: Math.round(app.previous / DAYS),
  opens: app.opens,
  previous_opens: app.previousOpens,
  reels: app.reels,
  previous_reels: Math.round(app.reels * 0.8),
  active_days: app.minutes > 0 ? (app.package.includes("spotify") ? 4 : 7) : 0,
  share_pct: Math.round((app.minutes / CURRENT_TOTAL) * 100),
  avg_session_minutes: Math.max(3, Math.round(app.minutes / Math.max(1, app.opens))),
  longest_session_minutes: Math.max(12, Math.round(app.minutes / 6)),
})).sort((left, right) => Math.abs(right.delta_minutes) - Math.abs(left.delta_minutes));

const categories: InsightCategory[] = Object.values(
  apps.reduce<Record<string, InsightCategory>>((buckets, app) => {
    const bucket = (buckets[app.category] ??= {
      category: app.category,
      minutes: 0,
      previous_minutes: 0,
      delta_minutes: 0,
      delta_pct: 0,
      share_pct: 0,
    });
    bucket.minutes += app.minutes;
    bucket.previous_minutes += app.previous_minutes;
    return buckets;
  }, {}),
)
  .map((category) => ({
    ...category,
    delta_minutes: category.minutes - category.previous_minutes,
    delta_pct: pct(category.minutes, category.previous_minutes),
    share_pct: Math.round((category.minutes / CURRENT_TOTAL) * 100),
  }))
  .sort((left, right) => Math.abs(right.delta_minutes) - Math.abs(left.delta_minutes));

const summary: InsightSummary = {
  score: 68,
  previous_score: 64,
  score_delta: 4,
  score_delta_pct: 6,
  phone_minutes: CURRENT_TOTAL,
  previous_phone_minutes: PREVIOUS_TOTAL,
  phone_delta_minutes: CURRENT_TOTAL - PREVIOUS_TOTAL,
  phone_delta_pct: pct(CURRENT_TOTAL, PREVIOUS_TOTAL),
  phone_daily_avg: Math.round(CURRENT_TOTAL / DAYS),
  previous_phone_daily_avg: Math.round(PREVIOUS_TOTAL / DAYS),
  focus_minutes: CURRENT_FOCUS_TOTAL,
  previous_focus_minutes: PREVIOUS_FOCUS_TOTAL,
  focus_delta_minutes: CURRENT_FOCUS_TOTAL - PREVIOUS_FOCUS_TOTAL,
  focus_delta_pct: pct(CURRENT_FOCUS_TOTAL, PREVIOUS_FOCUS_TOTAL),
  focus_ratio_pct: Math.min(
    100,
    Math.round((CURRENT_FOCUS_TOTAL / CURRENT_TOTAL) * 100),
  ),
  previous_focus_ratio_pct: Math.min(
    100,
    Math.round((PREVIOUS_FOCUS_TOTAL / PREVIOUS_TOTAL) * 100),
  ),
  screen_minutes: CURRENT_TOTAL - CURRENT_FOCUS_TOTAL,
  previous_screen_minutes: PREVIOUS_TOTAL - PREVIOUS_FOCUS_TOTAL,
  screen_delta_pct: pct(
    CURRENT_TOTAL - CURRENT_FOCUS_TOTAL,
    PREVIOUS_TOTAL - PREVIOUS_FOCUS_TOTAL,
  ),
  reels: CURRENT_REELS_TOTAL,
  previous_reels: PREVIOUS_REELS_TOTAL,
  reels_delta_pct: pct(CURRENT_REELS_TOTAL, PREVIOUS_REELS_TOTAL),
  opens: CURRENT_OPENS_TOTAL,
  previous_opens: PREVIOUS_OPENS_TOTAL,
  opens_delta_pct: pct(CURRENT_OPENS_TOTAL, PREVIOUS_OPENS_TOTAL),
  late_night_minutes: CURRENT_LATE_TOTAL,
  previous_late_night_minutes: PREVIOUS_LATE_TOTAL,
  late_night_delta_pct: pct(CURRENT_LATE_TOTAL, PREVIOUS_LATE_TOTAL),
  late_night_nights: CURRENT_LATE.filter((value) => value > 0).length,
  previous_late_night_nights: PREVIOUS_LATE.filter((value) => value > 0).length,
  longest_session_minutes: 74,
  longest_session_app: "Instagram",
  longest_session_package: "com.instagram.android",
  longest_session_date: daily[daily.length - 1].date,
};

export const DEMO_HEATMAP = HEATMAP;

export const DEMO_INSIGHTS: InsightsResponse = {
  days: DAYS,
  start: daily[0].date,
  end: daily[daily.length - 1].date,
  previous_start: daily[0].previous_date,
  previous_end: daily[daily.length - 1].previous_date,
  has_data: true,
  summary,
  daily,
  apps,
  categories,
  late_night: {
    label: "10pm–6am",
    hours: [
      { hour: 22, minutes: 40, previous_minutes: 28 },
      { hour: 23, minutes: 62, previous_minutes: 40 },
      { hour: 0, minutes: 0, previous_minutes: 0 },
      { hour: 1, minutes: 18, previous_minutes: 14 },
      { hour: 2, minutes: 24, previous_minutes: 18 },
      { hour: 3, minutes: 12, previous_minutes: 10 },
      { hour: 4, minutes: 4, previous_minutes: 4 },
      { hour: 5, minutes: 2, previous_minutes: 2 },
    ],
    apps: [
      { package: "com.instagram.android", app_name: "Instagram", minutes: 72, nights: 4 },
      { package: "com.google.android.youtube", app_name: "YouTube", minutes: 54, nights: 3 },
      { package: "com.whatsapp", app_name: "WhatsApp", minutes: 24, nights: 2 },
      { package: "com.spotify.music", app_name: "Spotify", minutes: 12, nights: 2 },
    ],
  },
  habits: {
    screen_budget: 240,
    under_budget_days: 5,
    over_budget_days: 2,
    current_focus_streak: 12,
    longest_focus_streak: 21,
    current_budget_streak: 3,
    avg_first_open: "07:42",
    avg_last_close: "23:18",
  },
  insights: [
    {
      kind: "warning",
      title: "Instagram is climbing",
      detail: "Up 15.6 min/day vs the previous 7 days.",
    },
    {
      kind: "win",
      title: "YouTube is cooling down",
      detail: "You are spending 9.7 min/day less than last period.",
    },
    {
      kind: "warning",
      title: "Late-night screen time",
      detail: "You used your phone after 10pm on 5 of 7 nights — 2.7h in total.",
    },
    {
      kind: "win",
      title: "Focus score is up 4 points",
      detail: "68/100 this period vs 64/100 in the previous period.",
    },
    {
      kind: "warning",
      title: "Phone time is higher than last period",
      detail: "26m more than the previous 7 days.",
    },
    {
      kind: "win",
      title: "5 days under budget",
      detail: "Your phone budget is 4h and 2 days went over.",
    },
  ],
};

export const DEMO_PATTERNS: PatternMetrics = (() => {
  const weekdayHours = Array.from({ length: 7 }, (_, weekday) =>
    Array.from({ length: 24 }, (_, hour) => {
      const weekend = weekday >= 5;
      let value = hour >= 8 && hour <= 22 ? 7 : 1;
      if (weekend) {
        value += hour >= 10 && hour <= 23 ? 7 : 0;
      } else {
        value += hour >= 9 && hour <= 18 ? 11 : 0;
      }
      return value + ((weekday * 11 + hour * 7) % 6);
    }),
  );
  const hourTotals = Array.from({ length: 24 }, (_, hour) =>
    weekdayHours.reduce((sum, row) => sum + row[hour], 0),
  );
  const peaks = [...hourTotals.keys()]
    .sort((left, right) => hourTotals[right] - hourTotals[left])
    .slice(0, 3);
  const quiet = [...hourTotals.keys()]
    .filter((hour) => hour >= 6)
    .sort((left, right) => hourTotals[left] - hourTotals[right])
    .slice(0, 3);
  return {
    period_days: 7,
    active_days: 7,
    daily_avg_minutes: 206,
    active_daily_avg_minutes: 206,
    daily_median_minutes: 205,
    weekday_avg_minutes: 211,
    weekend_avg_minutes: 186,
    weekday_active_days: 5,
    weekend_active_days: 2,
    peak_weekday: { day: "Wed", avg_minutes: 226 },
    consistency_pct: 82,
    active_streak: 7,
    longest_streak: 21,
    days_since_last: 0,
    best_day: { date: DEMO_INSIGHTS.end, label: short(DEMO_TODAY), minutes: 238 },
    lightest_day: {
      date: DEMO_INSIGHTS.daily[3].date,
      label: DEMO_INSIGHTS.daily[3].label,
      minutes: 172,
    },
    peak_hours: peaks.map((hour) => ({
      hour,
      minutes: hourTotals[hour],
      avg_minutes: Math.round(hourTotals[hour] / 7),
    })),
    quiet_hours: quiet.map((hour) => ({
      hour,
      minutes: hourTotals[hour],
      avg_minutes: Math.round(hourTotals[hour] / 7),
    })),
    avg_first_open: "07:42",
    avg_last_close: "23:18",
    sessions_per_active_day: 5.3,
    avg_gap_minutes: 38,
    longest_gap_minutes: 124,
    late_night_minutes: 162,
    late_night_nights: 5,
    late_window: { start: 22, end: 6 },
    under_budget_days: 5,
    over_budget_days: 2,
    focus_goal_days: 5,
    budget_minutes: 240,
    focus_goal_minutes: 150,
    weekday_hours: weekdayHours,
    hour_totals: hourTotals,
    week_start: 0,
  };
})();

export interface DemoActivityApp {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  opens: number;
  touches: number;
  reels: number;
  focus: boolean;
}

export const DEMO_ACTIVITY_APPS: DemoActivityApp[] = [
  { package: "com.instagram.android", app_name: "Instagram", category: "Social", minutes: 74, opens: 22, touches: 140, reels: 38, focus: false },
  { package: "com.google.android.youtube", app_name: "YouTube", category: "Entertainment", minutes: 58, opens: 11, touches: 96, reels: 22, focus: false },
  { package: "com.whatsapp", app_name: "WhatsApp", category: "Social", minutes: 41, opens: 18, touches: 88, reels: 0, focus: false },
  { package: "com.github.android", app_name: "GitHub", category: "Work", minutes: 32, opens: 7, touches: 41, reels: 0, focus: true },
  { package: "com.android.chrome", app_name: "Chrome", category: "Productivity", minutes: 28, opens: 9, touches: 52, reels: 0, focus: true },
  { package: "com.spotify.music", app_name: "Spotify", category: "Entertainment", minutes: 19, opens: 4, touches: 12, reels: 0, focus: false },
];

export interface DemoSite {
  domain: string;
  label: string;
  category: string;
  minutes: number;
  opens: number;
  share: number;
}

export const DEMO_BROWSER_SITES: DemoSite[] = [
  { domain: "github.com", label: "GitHub", category: "Work", minutes: 396, opens: 58, share: 34 },
  { domain: "docs.google.com", label: "Google Docs", category: "Work", minutes: 274, opens: 31, share: 24 },
  { domain: "youtube.com", label: "YouTube", category: "Entertainment", minutes: 186, opens: 24, share: 16 },
  { domain: "stackoverflow.com", label: "Stack Overflow", category: "Learning", minutes: 132, opens: 19, share: 11 },
  { domain: "figma.com", label: "Figma", category: "Work", minutes: 96, opens: 12, share: 8 },
  { domain: "news.ycombinator.com", label: "Hacker News", category: "News", minutes: 82, opens: 21, share: 7 },
];
