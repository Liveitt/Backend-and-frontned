export type Range = "year" | "week";

export interface HeatCell {
  date: string;
  value: number;
  screen: number;
  level: number;
  future: boolean;
  hour?: number;
}

export interface HeatRow {
  label: string;
  cells: (HeatCell | null)[];
}

export interface Heatmap {
  mode: Range;
  rows: HeatRow[];
  col_labels: string[];
  unit: string;
  max: number;
  total_minutes: number;
  start: string;
  end: string;
}

export interface AppUsage {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  opens: number;
  touches: number;
  reels: number;
}

export interface TodaySummary {
  date: string;
  focus_minutes: number;
  screen_minutes: number;
  score: number;
  opens: number;
  touches: number;
  reels: number;
  distractions: number;
}

export interface ActivityStats {
  focus_minutes: number;
  focus_hours: number;
  screen_minutes: number;
  screen_hours: number;
  score: number;
  peak_day: { date: string; minutes: number } | null;
  current_streak: number;
  longest_streak: number;
  delta_pct: number;
  reels: number;
  touches: number;
  opens: number;
  focus_ratio: number;
}

export interface ActivityResponse {
  range: Range;
  today: TodaySummary;
  stats: ActivityStats;
  goal_minutes: number;
  screen_budget: number;
  heatmap: Heatmap;
  apps: AppUsage[];
  max_app_minutes: number;
}

export interface Goal {
  id: number;
  title: string;
  category: string;
  done: boolean;
  position: number;
}

export interface GoalsResponse {
  date: string;
  intention: string;
  goals: Goal[];
  progress: { done: number; total: number };
  focus_minutes: number;
  screen_minutes: number;
  score: number;
  reels: number;
}

export interface AnalyticsPoint {
  date: string;
  label: string;
  weekday: string;
  focus: number;
  screen: number;
  score: number;
  reels: number;
}

export interface AnalyticsApp {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  opens: number;
  touches: number;
  reels: number;
}

export interface AnalyticsResponse {
  days: number;
  start: string;
  end: string;
  series: AnalyticsPoint[];
  apps: AnalyticsApp[];
  weekdays: { day: string; focus: number; screen: number }[];
  hours: { hour: number; focus: number }[];
  summary: {
    total_focus_minutes: number;
    avg_focus_minutes: number;
    avg_score: number;
    focus_delta_pct: number;
    total_screen_minutes: number;
    total_reels: number;
    focus_ratio: number;
    best_day: { date: string; label: string; minutes: number } | null;
  };
  takeaways: string[];
}

export interface Post {
  id: number;
  author: string;
  handle: string;
  initials: string;
  body: string;
  tag: string;
  likes: number;
  cheered: boolean;
  is_you: boolean;
  created_at: string;
}

export interface Leader {
  name: string;
  handle: string;
  initials: string;
  focus_hours: number;
  streak: number;
  is_you: boolean;
}

export interface CommunityResponse {
  posts: Post[];
  leaderboard: Leader[];
  tags: string[];
  stats: { focus_hours: number; streak: number; posts: number };
}

export interface ProfileResponse {
  name: string;
  handle: string;
  daily_focus_goal: number;
  screen_budget: number;
  track_apps: boolean;
  track_opens: boolean;
  track_touches: boolean;
  track_reels: boolean;
  overlay_bubble: boolean;
  sync_interval_minutes: number;
}

export interface AppTodayRow {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  opens: number;
  touches: number;
  reels: number;
  avg_session_minutes: number;
  last_closed: string | null;
  session_count: number;
}

export interface AppRangeRow extends AppTodayRow {
  daily_avg_minutes: number;
  active_days: number;
}

export interface PopularApp {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  share: number;
  avg_session_minutes: number;
  opens: number;
}

export interface AppsOverview {
  days: number;
  start: string;
  end: string;
  today: AppTodayRow[];
  range: AppRangeRow[];
  popular: {
    week: PopularApp | null;
    month: PopularApp | null;
  };
  totals: {
    minutes: number;
    opens: number;
    touches: number;
    reels: number;
    apps: number;
  };
}

export interface AppAnalysis {
  package: string;
  app_name: string;
  category: string;
  days: number;
  start: string;
  end: string;
  summary: {
    total_minutes: number;
    daily_avg_minutes: number;
    opens: number;
    touches: number;
    reels: number;
    avg_session_minutes: number;
    longest_session_minutes: number;
    session_count: number;
    last_closed: string | null;
    first_opened: string | null;
    peak_hour: number;
  };
  daily: { date: string; label: string; minutes: number; opens: number }[];
  hourly: { hour: number; minutes: number; opens: number }[];
  weekdays: { day: string; minutes: number; opens: number }[];
  durations: { label: string; count: number }[];
  sessions: { start: string; end: string; minutes: number }[];
}
