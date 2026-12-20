export type Range = "four" | "year" | "month" | "week";

export interface HeatCell {
  date: string;
  value: number;
  screen: number;
  phone?: number;
  focus_app?: number;
  reels?: number;
  opens?: number;
  level: number;
  future: boolean;
  hour?: number;
}

export interface Heatmap {
  mode: Range;
  label: string;
  unit: "day" | "hour";
  days: HeatCell[];
  hours: HeatCell[];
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
  /** Present on /api/activity rows: which day these totals came from. */
  date?: string;
}

export interface TodaySummary {
  date: string;
  focus_minutes: number;
  focus_app_minutes: number;
  screen_minutes: number;
  phone_minutes: number;
  score: number;
  opens: number;
  touches: number;
  reels: number;
  distractions: number;
}

export interface ActivityStats {
  focus_minutes: number;
  focus_hours: number;
  focus_app_minutes: number;
  screen_minutes: number;
  screen_hours: number;
  phone_minutes: number;
  phone_hours: number;
  score: number;
  peak_day: { date: string; minutes: number } | null;
  current_streak: number;
  longest_streak: number;
  /** Null when the previous week had no focus to compare against. */
  delta_pct: number | null;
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
  id: string;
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

export interface CarryOverResponse extends GoalsResponse {
  copied: number;
  source_day: string | null;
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
  /** Total minutes over the whole period. */
  minutes: number;
  /** `minutes` spread evenly across the period's days. */
  daily_avg_minutes: number;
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
    /** Null when the previous period had no focus to compare against. */
    focus_delta_pct: number | null;
    total_screen_minutes: number;
    total_reels: number;
    focus_ratio: number;
    best_day: { date: string; label: string; minutes: number } | null;
  };
  takeaways: string[];
}

export interface PatternMetrics {
  period_days: number;
  active_days: number;
  daily_avg_minutes: number;
  active_daily_avg_minutes: number;
  daily_median_minutes: number;
  weekday_avg_minutes: number;
  weekend_avg_minutes: number;
  weekday_active_days: number;
  weekend_active_days: number;
  peak_weekday: { day: string; avg_minutes: number } | null;
  consistency_pct: number;
  active_streak: number;
  longest_streak: number;
  days_since_last: number | null;
  best_day: { date: string; label: string; minutes: number } | null;
  lightest_day: { date: string; label: string; minutes: number } | null;
  peak_hours: { hour: number; minutes: number; avg_minutes: number }[];
  quiet_hours: { hour: number; minutes: number; avg_minutes: number }[];
  avg_first_open: string | null;
  avg_last_close: string | null;
  sessions_per_active_day: number;
  avg_gap_minutes: number;
  longest_gap_minutes: number;
  late_night_minutes: number;
  late_night_nights: number;
  late_window: { start: number; end: number };
  under_budget_days: number;
  over_budget_days: number;
  focus_goal_days: number;
  budget_minutes: number;
  focus_goal_minutes: number;
  weekday_hours: number[][];
  hour_totals: number[];
  week_start: number;
}

export interface ProfileResponse {
  name: string;
  handle: string;
  daily_focus_goal: number;
  screen_budget: number;
  late_night_start: number;
  late_night_end: number;
  week_start: number;
  track_apps: boolean;
  track_opens: boolean;
  track_touches: boolean;
  track_reels: boolean;
  overlay_bubble: boolean;
  sync_interval_minutes: number;
  focus_allowed_packages: string[];
  focus_allowed_domains: string[];
}

export interface DeviceInfo {
  id: string;
  name: string;
  token_hint: string;
  bound: boolean;
  created_at: string | null;
  last_seen: string | null;
  revoked: boolean;
  revoked_reason: string;
}

export interface DeviceListResponse {
  devices: DeviceInfo[];
}

export interface DeviceCreateResponse {
  device: DeviceInfo;
  token: string;
}

export interface FocusLockResponse {
  active: boolean;
  ends_at: string | null;
  ends_at_epoch_ms: number | null;
  remaining_seconds: number;
  label: string;
  allowed: string[];
  allowed_domains: string[];
}

export interface CategoryRow {
  category: string;
  total_minutes: number;
  avg_minutes: number;
  share_pct: number;
  total_opens: number;
  avg_opens: number;
  total_reels: number;
  avg_reels: number;
  apps: {
    package: string;
    app_name: string;
    avg_minutes: number;
    focus: boolean;
  }[];
}

export interface ReportApp {
  package: string;
  app_name: string;
  category: string;
  total_minutes: number;
  avg_minutes: number;
  share_pct: number;
  total_opens: number;
  avg_opens: number;
  total_reels: number;
  avg_reels: number;
  total_touches: number;
  active_days: number;
  avg_session_minutes: number;
  longest_session_minutes: number;
  focus: boolean;
}

export interface ReportResponse {
  days: number;
  start: string;
  end: string;
  /** Server's local "today" (YYYY-MM-DD), even when exclude_today=1 shifts end to yesterday. */
  today?: string;
  has_data: boolean;
  tracked_days: number;
  patterns?: PatternMetrics;
  summary: {
    avg_phone_minutes: number;
    total_phone_minutes: number;
    phone_share_pct: number;
    avg_screen_minutes: number;
    total_screen_minutes: number;
    avg_focus_minutes: number;
    total_focus_minutes: number;
    avg_focus_app_minutes: number;
    total_focus_app_minutes: number;
    avg_off_screen_minutes: number;
    avg_reels: number;
    total_reels: number;
    avg_opens: number;
    total_opens: number;
    avg_touches: number;
    total_touches: number;
    avg_session_minutes: number;
    longest_session_minutes: number;
    total_sessions: number;
    avg_sessions: number;
    sessions_per_day: number;
    avg_apps_per_day: number;
    active_apps: number;
    avg_first_open: string | null;
    avg_last_close: string | null;
    avg_first_open_minute: number | null;
    avg_last_close_minute: number | null;
    tracked_days: number;
    period_days: number;
    peak_hour: number | null;
    peak_hour_minutes: number;
    heaviest_weekday: { day: string; avg_minutes: number } | null;
    lightest_weekday: { day: string; avg_minutes: number } | null;
    top_app: {
      package: string;
      app_name: string;
      category: string;
      value: number;
    } | null;
    top_reel_app: {
      package: string;
      app_name: string;
      category: string;
      value: number;
    } | null;
    top_open_app: {
      package: string;
      app_name: string;
      category: string;
      value: number;
    } | null;
    top_category: {
      category: string;
      avg_minutes: number;
      share_pct: number;
    } | null;
    max_reels_day: { date: string; label: string; reels: number } | null;
    max_phone_day: { date: string; label: string; minutes: number } | null;
  };
  apps: ReportApp[];
  categories: CategoryRow[];
  daily: {
    date: string;
    label: string;
    weekday: string;
    phone: number;
    screen: number;
    focus: number;
    reels: number;
    opens: number;
  }[];
  hours: {
    hour: number;
    avg_minutes: number;
    avg_focus: number;
    avg_other: number;
    total_minutes: number;
  }[];
  weekdays: {
    day: string;
    avg_phone: number;
    avg_screen: number;
    avg_focus: number;
  }[];
}

export interface DayDetailApp {
  package: string;
  app_name: string;
  category: string;
  minutes: number;
  opens: number;
  touches: number;
  reels: number;
  share_pct: number;
  focus: boolean;
}

export interface DayDetailSession {
  package: string;
  app_name: string;
  start: string;
  end: string;
  minutes: number;
  focus: boolean;
}

export interface DayDetailResponse {
  date: string;
  label: string;
  weekday: string;
  has_data: boolean;
  summary: {
    phone_minutes: number;
    screen_minutes: number;
    focus_minutes: number;
    focus_app_minutes: number;
    manual_focus_minutes: number;
    reels: number;
    opens: number;
    touches: number;
    score: number;
  };
  apps: DayDetailApp[];
  categories: CategoryRow[];
  hourly: { hour: number; screen: number; focus: number }[];
  sessions: DayDetailSession[];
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
  focus: boolean;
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
    /** Minutes covered by logged sessions (may trail total_minutes when
     *  visits are shorter than a minute or sessions were capped). */
    sessions_total_minutes?: number;
    daily_avg_minutes: number;
    active_daily_avg_minutes: number;
    share_of_screen_pct: number;
    previous_total_minutes: number;
    previous_daily_avg_minutes: number;
    change_pct: number | null;
    best_day: { date: string; label: string; minutes: number } | null;
    opens: number;
    touches: number;
    reels: number;
    avg_session_minutes: number;
    longest_session_minutes: number;
    session_count: number;
    last_closed: string | null;
    first_opened: string | null;
    active_days: number;
    sessions_per_day: number;
    avg_first_open: string | null;
    avg_last_close: string | null;
    avg_first_open_minute: number | null;
    avg_last_close_minute: number | null;
    peak_hour: number | null;
    apps: number;
  };
  daily: {
    date: string;
    label: string;
    minutes: number;
    opens: number;
    first_open: string | null;
    last_close: string | null;
    first_open_minute: number | null;
    last_close_minute: number | null;
  }[];
  hourly: { hour: number; minutes: number; opens: number }[];
  weekdays: { day: string; minutes: number; opens: number }[];
  durations: { label: string; count: number }[];
  sessions: {
    start: string;
    end: string;
    minutes: number;
    seconds?: number | null;
    app_name?: string;
  }[];
  timeline: {
    date: string;
    label: string;
    weekday: string;
    total_minutes: number;
    sessions: {
      start: string;
      end: string;
      minutes: number;
      seconds?: number | null;
      app_name: string;
      package: string;
      start_minute: number;
      end_minute: number;
    }[];
  }[];
  timeline_days: number;
  patterns?: PatternMetrics;
}

export interface BrowserDomain {
  domain: string;
  label: string;
  category: string;
  minutes: number;
  previous_minutes: number;
  change_pct: number | null;
  avg_minutes: number;
  opens: number;
  avg_opens: number;
  active_days: number;
  share_pct: number;
  last_used: string | null;
  days_since_last: number | null;
  active_streak: number;
  longest_streak: number;
  session_count: number;
  avg_session_minutes: number;
  longest_session_minutes: number;
  sessions_per_active_day: number;
}

export interface BrowserCategory {
  category: string;
  total_minutes: number;
  avg_minutes: number;
  share_pct: number;
  total_opens: number;
  avg_opens: number;
  domains: BrowserDomain[];
}

export interface BrowserReport extends AppAnalysis {
  has_data: boolean;
  /** Server's local "today" (YYYY-MM-DD); anchors budget/heatmap when the
   *  browser's timezone differs from the backend's. */
  today?: string;
  domains: BrowserDomain[];
  categories: BrowserCategory[];
}

export interface InsightSummary {
  score: number;
  previous_score: number;
  score_delta: number;
  score_delta_pct: number | null;
  phone_minutes: number;
  previous_phone_minutes: number;
  phone_delta_minutes: number;
  phone_delta_pct: number | null;
  phone_daily_avg: number;
  previous_phone_daily_avg: number;
  focus_minutes: number;
  previous_focus_minutes: number;
  focus_delta_minutes: number;
  focus_delta_pct: number | null;
  focus_ratio_pct: number;
  previous_focus_ratio_pct: number;
  screen_minutes: number;
  previous_screen_minutes: number;
  screen_delta_pct: number | null;
  reels: number;
  previous_reels: number;
  reels_delta_pct: number | null;
  opens: number;
  previous_opens: number;
  opens_delta_pct: number | null;
  late_night_minutes: number;
  previous_late_night_minutes: number;
  late_night_delta_pct: number | null;
  late_night_nights: number;
  previous_late_night_nights: number;
  longest_session_minutes: number;
  longest_session_app: string | null;
  longest_session_package: string | null;
  longest_session_date: string | null;
}

export interface InsightApp {
  package: string;
  app_name: string;
  category: string;
  focus: boolean;
  minutes: number;
  previous_minutes: number;
  delta_minutes: number;
  delta_pct: number | null;
  daily_avg_minutes: number;
  previous_daily_avg_minutes: number;
  opens: number;
  previous_opens: number;
  reels: number;
  previous_reels: number;
  active_days: number;
  share_pct: number;
  avg_session_minutes: number;
  longest_session_minutes: number;
}

export interface InsightCategory {
  category: string;
  minutes: number;
  previous_minutes: number;
  delta_minutes: number;
  delta_pct: number | null;
  share_pct: number;
}

export interface InsightDay {
  date: string;
  previous_date: string;
  label: string;
  previous_label: string;
  phone: number;
  previous_phone: number;
  focus: number;
  previous_focus: number;
  reels: number;
  previous_reels: number;
  opens: number;
  previous_opens: number;
  late_night: number;
}

export interface InsightNote {
  kind: "win" | "warning" | "info";
  title: string;
  detail: string;
}

export interface InsightsResponse {
  days: number;
  start: string;
  end: string;
  previous_start: string;
  previous_end: string;
  has_data: boolean;
  summary: InsightSummary;
  daily: InsightDay[];
  apps: InsightApp[];
  categories: InsightCategory[];
  patterns?: PatternMetrics;
  late_night: {
    label: string;
    hours: { hour: number; minutes: number; previous_minutes: number }[];
    apps: {
      package: string;
      app_name: string;
      minutes: number;
      nights: number;
    }[];
  };
  habits: {
    screen_budget: number;
    under_budget_days: number;
    over_budget_days: number;
    current_focus_streak: number;
    longest_focus_streak: number;
    current_budget_streak: number;
    avg_first_open: string | null;
    avg_last_close: string | null;
  };
  insights: InsightNote[];
}

export interface TrackingSourceStatus {
  connected: boolean;
  days: number;
  last_day: string | null;
}

export interface SetupStatus {
  today?: string;
  phone: TrackingSourceStatus;
  browser: TrackingSourceStatus;
}

export interface PatternsResponse {
  days: number;
  start: string;
  end: string;
  has_data: boolean;
  patterns: PatternMetrics;
}

export interface FocusStats {
  days: number;
  start: string;
  end: string;
  has_data: boolean;
  summary: {
    total_minutes: number;
    sessions: number;
    active_days: number;
    avg_session_minutes: number;
    avg_daily_minutes: number;
    avg_active_day_minutes: number;
    longest_session_minutes: number;
    best_day: { date: string; label: string; minutes: number } | null;
    current_streak: number;
    longest_streak: number;
    goal_minutes: number;
    goal_days: number;
    goal_completion_pct: number;
  };
  daily: { date: string; label: string; minutes: number; sessions: number }[];
  techniques: {
    label: string;
    sessions: number;
    minutes: number;
    share_pct: number;
  }[];
  hours: { hour: number; minutes: number }[];
  weekdays: { day: string; minutes: number }[];
  recent: { label: string; minutes: number; started_at: string }[];
}
