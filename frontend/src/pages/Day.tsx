import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  Film,
  Layers,
  MousePointerClick,
  Repeat2,
  Sunrise,
  Sunset,
  Target,
  Timer,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { AppIcon } from "../components/AppIcon";
import { CategoryBreakdown } from "../components/CategoryBreakdown";
import { CountUp } from "../components/CountUp";
import { PageSkeleton, ErrorState } from "../components/States";
import { WaitingHero } from "./Setup";
import { useApi } from "../hooks";
import type { ReportResponse } from "../types";
import { formatMinutes, formatNumber } from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 10.5 };

function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

function ReportTip({ active, payload, label, hourChart }: any) {
  if (!active || !payload?.length) return null;
  const title =
    hourChart && typeof label === "number"
      ? `${hourLabel(label)}:00`
      : String(label);
  return (
    <div className="chart-tip">
      <strong>{title}</strong>
      {payload.map((item: any) => (
        <span key={item.dataKey}>
          <i style={{ background: item.color ?? item.fill ?? "#938a7d" }} />
          {item.name}:{" "}
          {item.dataKey === "reels"
            ? formatNumber(item.value)
            : formatMinutes(item.value)}
        </span>
      ))}
    </div>
  );
}

export function DayPage() {
  const [days, setDays] = useState("30");
  const [showAll, setShowAll] = useState(false);
  const report = useApi<ReportResponse>(`/report?days=${days}`);
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();

  if (report.error && !report.data) {
    return <ErrorState message={report.error} onRetry={report.reload} />;
  }
  if (!report.data) {
    return <PageSkeleton />;
  }

  const data = report.data;
  const { summary, apps, daily, hours, weekdays } = data;
  const visibleApps = showAll ? apps : apps.slice(0, 8);
  const topApp = apps[0];
  const heaviest = summary.heaviest_weekday;

  const insights: { label: string; text: string }[] = [];
  if (topApp) {
    insights.push({
      label: "Top app",
      text: `${topApp.app_name} takes ${formatMinutes(topApp.avg_minutes)} of an average day — ${topApp.share_pct}% of your app time.`,
    });
  }
  if (summary.top_category) {
    insights.push({
      label: "Categories",
      text: `${summary.top_category.category} apps take ${formatMinutes(Math.round(summary.top_category.avg_minutes))} a day — ${summary.top_category.share_pct}% of app time.`,
    });
  }
  if (summary.avg_reels > 0) {
    insights.push({
      label: "Reels",
      text: `You scroll about ${formatNumber(summary.avg_reels)} reels a day, ${formatNumber(summary.total_reels)} in ${summary.period_days} days.${
        summary.max_reels_day
          ? ` The biggest day was ${summary.max_reels_day.label} with ${formatNumber(summary.max_reels_day.reels)}.`
          : ""
      }`,
    });
  }
  if (summary.avg_opens > 0 && summary.top_open_app) {
    insights.push({
      label: "Opens",
      text: `${summary.top_open_app.app_name} is your most opened app at ${formatNumber(summary.top_open_app.value)} times a day; across all apps you open something ${formatNumber(summary.avg_opens)} times a day.`,
    });
  }
  if (
    summary.heaviest_weekday &&
    summary.lightest_weekday &&
    summary.heaviest_weekday.day !== summary.lightest_weekday.day
  ) {
    insights.push({
      label: "Rhythm",
      text: `${summary.heaviest_weekday.day} is your heaviest day at ${formatMinutes(summary.heaviest_weekday.avg_minutes)}; ${summary.lightest_weekday.day} is lightest at ${formatMinutes(summary.lightest_weekday.avg_minutes)}.`,
    });
  }
  if (summary.avg_focus_minutes > 0) {
    insights.push({
      label: "Focus",
      text: `You log ${formatMinutes(summary.avg_focus_minutes)} of focus on an average day, including ${formatMinutes(summary.avg_focus_app_minutes)} in the apps you allow. Your longest single session was ${formatMinutes(summary.longest_session_minutes)}.`,
    });
  }

  const focusShare = Math.min(
    100,
    Math.max(0, (summary.avg_focus_app_minutes / 1440) * 100),
  );
  const otherScreenShare = Math.min(
    100 - focusShare,
    Math.max(0, (summary.avg_screen_minutes / 1440) * 100),
  );

  if (!data.has_data) {
    return (
      <motion.main className="page">
        <PageHeader
          eyebrow={`Report · last ${data.days} days`}
          title="Your day"
          subtitle="Out of 24 hours, here is what your phone took — average app time, reels, opens and the hours you use most."
          actions={
            <Segmented
              options={[
                { value: "7", label: "7D" },
                { value: "30", label: "30D" },
                { value: "90", label: "90D" },
              ]}
              value={days}
              onChange={setDays}
              layoutId="report-range"
              label="Report range"
            />
          }
        />

        <div className="home-stack">
          <WaitingHero
            icon={<CalendarDays size={22} />}
            eyebrow="WAITING FOR FIRST SYNC"
            title="Your first day report is on its way"
            body="This page stays quiet until the tracker syncs a day. Then it shows your average day at a glance — no setup beyond the tracker itself."
            points={[
              "Average split across 24 hours — focus, other screen, off screen",
              "First-open and last-close rhythm, visits and apps per day",
              "Per-app daily time, categories, reels and weekday rhythm",
            ]}
          />
        </div>
      </motion.main>
    );
  }

  return (
    <motion.main
      className="page"
    >
      <PageHeader
        eyebrow={`Report · last ${data.days} days`}
        title="Your day"
        subtitle="Out of 24 hours, here is what your phone took — average app time, reels, opens and the hours you use most."
        actions={
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
            ]}
            value={days}
            onChange={setDays}
            layoutId="report-range"
            label="Report range"
          />
        }
      />

      <div className="home-stack">
          <motion.section
            className="card report-hero"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="report-hero-grid">
              <div className="report-hero-copy">
                <span className="eyebrow">AVERAGE TRACKED DAY</span>
                <div className="report-big">
                  {formatMinutes(summary.avg_phone_minutes)}
                </div>
                <p className="report-hero-sub">
                  on your phone · {summary.phone_share_pct}% of the day
                </p>

                <div className="day-split">
                  <div
                    className="day-split-bar"
                    role="img"
                    aria-label={`Focus apps ${formatMinutes(
                      summary.avg_focus_app_minutes,
                    )}; other screen ${formatMinutes(
                      summary.avg_screen_minutes,
                    )}; off screen ${formatMinutes(
                      summary.avg_off_screen_minutes,
                    )}`}
                  >
                    <span
                      className="focus"
                      style={{ width: `${focusShare}%` }}
                    />
                    <span
                      className="screen"
                      style={{ width: `${otherScreenShare}%` }}
                    />
                  </div>
                  <div className="day-split-legend">
                    <span>
                      <i className="on" /> Focus apps{" "}
                      <strong>
                        {formatMinutes(summary.avg_focus_app_minutes)}
                      </strong>
                    </span>
                    <span>
                      <i className="mid" /> Other screen{" "}
                      <strong>{formatMinutes(summary.avg_screen_minutes)}</strong>
                    </span>
                    <span>
                      <i className="off" /> Off screen{" "}
                      <strong>
                        {formatMinutes(summary.avg_off_screen_minutes)}
                      </strong>
                    </span>
                  </div>
                </div>

                <p className="report-hero-note">
                  Averaged over {summary.tracked_days} tracked{" "}
                  {summary.tracked_days === 1 ? "day" : "days"}. Apps you allow
                  in focus mode count as focus here, not other screen time.
                </p>
              </div>

              <div className="report-stat-grid">
                <div className="report-stat">
                  <Target size={14} />
                  <span>Focus apps a day</span>
                  <strong>
                    {formatMinutes(summary.avg_focus_app_minutes)}
                  </strong>
                </div>
                <div className="report-stat">
                  <Clock3 size={14} />
                  <span>Focus total a day</span>
                  <strong>{formatMinutes(summary.avg_focus_minutes)}</strong>
                </div>
                <div className="report-stat">
                  <Timer size={14} />
                  <span>Avg visit</span>
                  <strong>{formatMinutes(summary.avg_session_minutes)}</strong>
                </div>
                <div className="report-stat">
                  <CalendarDays size={14} />
                  <span>Tracked days</span>
                  <strong>
                    {summary.tracked_days}
                    <em> / {summary.period_days}</em>
                  </strong>
                </div>
                <div className="report-stat">
                  <Sunrise size={14} />
                  <span>First open</span>
                  <strong>{summary.avg_first_open ?? "—"}</strong>
                </div>
                <div className="report-stat">
                  <Sunset size={14} />
                  <span>Last close</span>
                  <strong>{summary.avg_last_close ?? "—"}</strong>
                </div>
                <div className="report-stat">
                  <Repeat2 size={14} />
                  <span>Recorded visits a day</span>
                  <strong>{formatNumber(summary.avg_sessions)}</strong>
                </div>
                <div className="report-stat">
                  <Layers size={14} />
                  <span>Apps a day</span>
                  <strong>{formatNumber(summary.avg_apps_per_day)}</strong>
                </div>
              </div>
            </div>

            <div className="report-hours">
              <div className="report-hours-head">
                <div>
                  <h2>Your 24 hours</h2>
                  <p>
                    Average screen minutes at each hour, split by focus apps and
                    other screen
                  </p>
                </div>
                <div className="report-hours-meta">
                  <div className="analysis-legend">
                    <span>
                      <i style={{ background: "#efe8dc" }} /> Focus apps
                    </span>
                    <span>
                      <i style={{ background: "#4f483f" }} /> Other screen
                    </span>
                  </div>
                  {summary.peak_hour !== null && (
                    <span className="badge">
                      Peak {hourLabel(summary.peak_hour)}:00 ·{" "}
                      {formatMinutes(summary.peak_hour_minutes)}
                    </span>
                  )}
                </div>
              </div>
              <div className="report-hours-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={hours}
                    margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
                    barCategoryGap="22%"
                  >
                    <CartesianGrid
                      strokeDasharray="2 7"
                      vertical={false}
                      stroke="rgba(255,245,232,0.05)"
                    />
                    <XAxis
                      dataKey="hour"
                      tick={axisTick}
                      tickLine={false}
                      axisLine={false}
                      interval={2}
                      tickFormatter={(value: number) => hourLabel(value)}
                      dy={6}
                    />
                    <YAxis hide />
                    <Tooltip
                      content={<ReportTip hourChart />}
                      cursor={{ fill: "rgba(255,245,232,0.04)" }}
                    />
                    <Bar
                      dataKey="avg_focus"
                      name="Focus apps"
                      stackId="screen"
                      fill="#efe8dc"
                      isAnimationActive={!reduceMotion}
                      animationDuration={600}
                    />
                    <Bar
                      dataKey="avg_other"
                      name="Other screen"
                      stackId="screen"
                      fill="#4f483f"
                      radius={[3, 3, 1, 1]}
                      isAnimationActive={!reduceMotion}
                      animationDuration={600}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="report-hours-note">
                Each bar is the average minutes on screen at that hour. Focus
                apps are the light part; other screen is the darker part. Quiet
                hours mean the phone stayed down.
              </p>
            </div>
          </motion.section>

          <motion.section
            className="card report-insights"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.45,
              delay: 0.05,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">The short version</h2>
                <p className="card-sub">What stands out across this period</p>
              </div>
            </div>
            {insights.length === 0 ? (
              <p className="empty-note">
                No patterns yet. Sync a day and this section fills itself.
              </p>
            ) : (
              <ul className="report-insight-list">
                {insights.map((insight, index) => (
                  <li key={insight.label}>
                    <span className="report-insight-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <strong>{insight.label}</strong>
                      <p>{insight.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>

          <motion.section
            className="card report-apps-card"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.45,
              delay: 0.1,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">Where the time goes</h2>
                <p className="card-sub">
                  Average per tracked day · tap an app for its full history
                </p>
              </div>
              <span className="badge">{apps.length} apps</span>
            </div>

            <div className="report-app-list">
              {visibleApps.map((app) => (
                <button
                  type="button"
                  key={app.package}
                  className="report-app-row"
                  onClick={() =>
                    navigate(`/app/activity/${encodeURIComponent(app.package)}`)
                  }
                >
                  <AppIcon pkg={app.package} size={32} />
                  <span className="report-app-body">
                    <span className="report-app-top">
                      <strong>
                        {app.app_name}
                        {app.focus && <em className="focus-tag">focus</em>}
                      </strong>
                      <span>
                        {formatMinutes(app.avg_minutes)}
                        <em> / day</em>
                      </span>
                    </span>
                    <span className="report-app-bar">
                      <span
                        style={{
                          width: `${Math.min(100, Math.max(2, app.share_pct))}%`,
                        }}
                      />
                    </span>
                    <span className="report-app-meta">
                      <span>{app.share_pct}% of app time</span>
                      <span>{formatNumber(app.avg_opens)} opens/day</span>
                      {app.avg_reels > 0 && (
                        <span>{formatNumber(app.avg_reels)} reels/day</span>
                      )}
                      {app.avg_session_minutes > 0 && (
                        <span>{formatMinutes(app.avg_session_minutes)} avg visit</span>
                      )}
                    </span>
                  </span>
                  <ChevronRight size={15} className="report-app-arrow" />
                </button>
              ))}
            </div>

            {apps.length === 0 && (
              <p className="empty-note">
                No app rows yet. Once the phone syncs, this list fills itself.
              </p>
            )}
            {apps.length > 8 && (
              <div className="show-all-row">
                <button
                  type="button"
                  className="show-all"
                  aria-expanded={showAll}
                  onClick={() => setShowAll((value) => !value)}
                >
                  {showAll ? "Show top 8" : `Show all ${apps.length} apps`}
                  <ChevronDown
                    size={14}
                    className={showAll ? "flip" : ""}
                    aria-hidden="true"
                  />
                </button>
              </div>
            )}
          </motion.section>

          <motion.section
            className="card report-category-card"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.45,
              delay: 0.13,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">By category</h2>
                <p className="card-sub">
                  Social, productivity, entertainment and the rest
                </p>
              </div>
            </div>
            <CategoryBreakdown categories={data.categories} />
          </motion.section>

          <div className="report-habits">
            <motion.section
              className="card report-habit"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.45,
                delay: 0.14,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <div className="report-habit-head">
                <span className="report-habit-icon">
                  <Film size={17} />
                </span>
                <div>
                  <h2>Reels</h2>
                  <p>Short-video scrolls</p>
                </div>
              </div>
              <div className="report-habit-number">
                <CountUp value={summary.avg_reels} />
                <span>a day</span>
              </div>
              <p className="report-habit-unit">
                {formatNumber(summary.total_reels)} in {summary.period_days} days
              </p>
              {summary.top_reel_app && (
                <div className="report-habit-app">
                  <AppIcon pkg={summary.top_reel_app.package} size={26} />
                  <span>{summary.top_reel_app.app_name}</span>
                  <strong>
                    {formatNumber(summary.top_reel_app.value)}
                    <em> / day</em>
                  </strong>
                </div>
              )}
              {summary.max_reels_day && (
                <p className="report-habit-note">
                  Biggest day: {summary.max_reels_day.label} ·{" "}
                  {formatNumber(summary.max_reels_day.reels)}
                </p>
              )}
            </motion.section>

            <motion.section
              className="card report-habit"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.45,
                delay: 0.18,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <div className="report-habit-head">
                <span className="report-habit-icon">
                  <MousePointerClick size={17} />
                </span>
                <div>
                  <h2>Opens</h2>
                  <p>How often an app comes forward</p>
                </div>
              </div>
              <div className="report-habit-number">
                <CountUp value={summary.avg_opens} />
                <span>a day</span>
              </div>
              <p className="report-habit-unit">
                {formatNumber(summary.total_opens)} in {summary.period_days} days
              </p>
              {summary.top_open_app && (
                <div className="report-habit-app">
                  <AppIcon pkg={summary.top_open_app.package} size={26} />
                  <span>{summary.top_open_app.app_name}</span>
                  <strong>
                    {formatNumber(summary.top_open_app.value)}
                    <em> / day</em>
                  </strong>
                </div>
              )}
              <p className="report-habit-note">
                {formatNumber(summary.avg_touches)} touches a day
              </p>
            </motion.section>
          </div>

          <div className="report-charts">
            <motion.section
              className="card report-chart-card"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.45,
                delay: 0.22,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <div className="card-head">
                <div>
                  <h2 className="card-title">Day by day</h2>
                  <p className="card-sub">Phone time and reels</p>
                </div>
              </div>
              <div className="report-chart-body">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={daily}
                    margin={{ top: 6, right: 4, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="2 7"
                      vertical={false}
                      stroke="rgba(255,245,232,0.05)"
                    />
                    <XAxis
                      dataKey="label"
                      tick={axisTick}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={28}
                      dy={6}
                    />
                    <YAxis yAxisId="screen" hide />
                    <YAxis yAxisId="reels" orientation="right" hide />
                    <Tooltip content={<ReportTip />} />
                    <Bar
                      yAxisId="screen"
                      dataKey="phone"
                      name="Phone"
                      fill="#b7ad9e"
                      radius={[3, 3, 1, 1]}
                      isAnimationActive={!reduceMotion}
                      animationDuration={600}
                    />
                    <Line
                      yAxisId="reels"
                      type="monotone"
                      dataKey="reels"
                      name="Reels"
                      stroke="#938a7d"
                      strokeWidth={1.4}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={!reduceMotion}
                      animationDuration={600}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </motion.section>

            <motion.section
              className="card report-chart-card"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.45,
                delay: 0.26,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <div className="card-head">
                <div>
                  <h2 className="card-title">Your week</h2>
                  <p className="card-sub">Average phone time by weekday</p>
                </div>
              </div>
              <div className="report-chart-body">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={weekdays}
                    margin={{ top: 6, right: 4, left: 0, bottom: 0 }}
                    barCategoryGap="30%"
                  >
                    <CartesianGrid
                      strokeDasharray="2 7"
                      vertical={false}
                      stroke="rgba(255,245,232,0.05)"
                    />
                    <XAxis
                      dataKey="day"
                      tick={axisTick}
                      tickLine={false}
                      axisLine={false}
                      dy={6}
                    />
                    <YAxis hide />
                    <Tooltip
                      content={<ReportTip />}
                      cursor={{ fill: "rgba(255,245,232,0.04)" }}
                    />
                    <Bar
                      dataKey="avg_phone"
                      name="Phone"
                      radius={[4, 4, 1, 1]}
                      isAnimationActive={!reduceMotion}
                      animationDuration={600}
                    >
                      {weekdays.map((day) => (
                        <Cell
                          key={day.day}
                          fill={
                            day.day === heaviest?.day ? "#efe8dc" : "#4f483f"
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </motion.section>
          </div>
      </div>
    </motion.main>
  );
}
