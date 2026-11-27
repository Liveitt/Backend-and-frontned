import { useCallback, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Sector,
  Tooltip,
} from "recharts";
import { ChevronDown, ChevronLeft, ChevronRight, Clock3, Film, LayoutDashboard, Target, Timer } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { Heatmap } from "../components/Heatmap";
import { AppIcon } from "../components/AppIcon";
import { CountUp } from "../components/CountUp";
import { AnalysisBlock } from "../components/AnalysisBlock";
import { DayDetail } from "../components/DayDetail";
import { AverageDay } from "../components/AverageDay";
import { WaitingHero } from "./Setup";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import type { ActivityResponse, AnalyticsResponse, BrowserReport, Range } from "../types";
import { formatMinutes, longDate } from "../utils";

const SLICE = [
  "#e9e3d9",
  "#ccc2b3",
  "#9a9184",
  "#7a7266",
  "#555046",
  "#3d3730",
  "#28241f",
  "#1a1815",
  "#13110f",
];

const RANGE_OPTIONS = [
  { value: "four", label: "4M" },
  { value: "year", label: "Year" },
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
];

const rise = {
  hidden: { opacity: 0, y: 14 },
  show: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: 0.04 + index * 0.05,
      duration: 0.5,
      ease: [0.22, 1, 0.36, 1] as const,
    },
  }),
};

function PieTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  return (
    <div className="chart-tip">
      <strong>{item.name}</strong>
      <span>
        <i style={{ background: item.payload?.fill ?? "#7a7266" }} />
        {formatMinutes(item.value)} / day · {Math.round((item.percent ?? 0) * 100)}%
      </span>
    </div>
  );
}

export function HomePage() {
  const [range, setRange] = useState<Range>("four");
  const [view, setView] = useState<"bars" | "circle">("circle");
  const [showAll, setShowAll] = useState(false);
  const [activeSlice, setActiveSlice] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const closeDay = useCallback(() => setSelectedDay(null), []);
  const reduceMotion = useReducedMotion();

  const now = new Date();
  const fourMonthsStart = new Date(
    now.getFullYear(),
    now.getMonth() - 3,
    1,
  );
  const days =
    range === "four"
      ? Math.max(
          7,
          Math.floor(
            (now.getTime() - fourMonthsStart.getTime()) / 86_400_000,
          ) + 1,
        )
      : range === "year"
        ? Math.min(
            365,
            Math.max(
              7,
              Math.floor(
                (now.getTime() - new Date(now.getFullYear(), 0, 1).getTime()) /
                  86_400_000,
              ) + 1,
            ),
          )
        : range === "month"
          ? Math.max(1, now.getDate())
          : 7;

  const activity = useApi<ActivityResponse>(`/activity?range=${range}`);
  const analytics = useApi<AnalyticsResponse>(`/analytics?days=${days}`);
  const browser = useApi<BrowserReport>("/browser?days=30");

  const loading =
    (activity.loading && !activity.data) || (analytics.loading && !analytics.data);
  const error =
    (activity.error && !activity.data) || (analytics.error && !analytics.data);

  if (error) {
    return (
      <ErrorState
        message={activity.error || analytics.error || "Unknown error"}
        onRetry={() => {
          activity.reload();
          analytics.reload();
        }}
      />
    );
  }
  const phoneReady = !!activity.data && !!analytics.data;
  const phoneHasData =
    !!activity.data &&
    !!analytics.data &&
    (activity.data.stats.focus_minutes > 0 ||
      activity.data.today.focus_minutes > 0 ||
      analytics.data.apps.length > 0);

  if (
    loading ||
    !activity.data ||
    !analytics.data ||
    (!phoneHasData && browser.loading && !browser.data)
  ) {
    return <PageSkeleton />;
  }

  const { apps, summary } = analytics.data;

  if (!phoneHasData) {
    if (browser.data?.has_data) {
      return (
        <motion.main className="page">
          <PageHeader
            eyebrow={longDate(activity.data.today.date)}
            title="Overview"
            subtitle="Your laptop browsing — minutes and check-ins per site, hostnames only."
          />

          <div className="home-stack">
            <AnalysisBlock data={browser.data} mode="sites" />
          </div>
        </motion.main>
      );
    }
    return (
      <motion.main className="page">
        <PageHeader
          eyebrow={longDate(activity.data.today.date)}
          title="Overview"
          subtitle="Where the day actually goes — focus, other screen, and the apps in between."
          actions={
            <Segmented
              options={RANGE_OPTIONS}
              value={range}
              onChange={(value) => setRange(value as Range)}
              layoutId="home-range"
              label="Overview range"
            />
          }
        />

        <div className="home-stack">
          <WaitingHero
            icon={<LayoutDashboard size={22} />}
            eyebrow="WAITING FOR FIRST SYNC"
            title="Your overview is taking shape"
            body="Nothing to chart yet — the heatmap, averages and app breakdown appear after the phone tracker syncs its first day. Laptop browsing lives on the Browser page."
            points={[
              "A focus heatmap of every day, green where focus ran deep",
              "Focus average, busiest app and a 24-hour average day",
              "Where the time went — per app, per category",
            ]}
          />
        </div>
      </motion.main>
    );
  }

  const totalApps = apps.reduce((sum, app) => sum + app.minutes, 0);
  const maxApp = Math.max(1, ...apps.map((app) => app.minutes));
  const topApps = apps.slice(0, 8);
  const rest = apps.slice(8);
  const topApp = apps[0];

  const donutApps =
    showAll || rest.length === 0
      ? apps
      : [
          ...topApps,
          {
            package: "",
            app_name: "Other",
            category: `${rest.length} apps`,
            minutes: Math.max(
              0,
              totalApps - topApps.reduce((sum, app) => sum + app.minutes, 0),
            ),
            opens: 0,
            touches: 0,
            reels: 0,
          },
        ];

  const barApps = showAll ? apps : topApps;
  const focusLabel =
    range === "four"
      ? "last 4 months"
      : range === "year"
        ? "this year"
        : range === "month"
          ? "this month"
          : "this week";
  const periodLabel =
    range === "four"
      ? "last 4 months"
      : range === "year"
        ? "this year"
        : range === "month"
          ? "this month"
          : "last 7 days";
  const heatUnit = range === "week" ? "one square = one hour" : "one square = one day";

  return (
    <motion.main
      className="page"
    >
      <PageHeader
        eyebrow={longDate(activity.data.today.date)}
        title="Overview"
        subtitle="Where the day actually goes — focus, other screen, and the apps in between."
        actions={
          <Segmented
            options={RANGE_OPTIONS}
            value={range}
            onChange={(value) => setRange(value as Range)}
            layoutId="home-range"
            label="Overview range"
          />
        }
      />

      <div className="home-stack">
        <motion.section
          className="card"
          custom={0}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Focus map</h2>
              <p className="card-sub">
                {activity.data.heatmap.label} · {heatUnit} · click a day for the
                full breakdown
              </p>
            </div>
            <div className="heatmap-card-actions">
              <span className="heatmap-hint">
                <span
                  className="legend-swatch"
                  style={{ background: "#0a2313" }}
                />{" "}
                quiet
                <span
                  className="legend-swatch"
                  style={{ background: "#30d158" }}
                />{" "}
                deep
              </span>
              {range === "four" && (
                <button
                  type="button"
                  className="heatmap-nav"
                  onClick={() => setRange("year")}
                  aria-label="Show the full year heatmap"
                  title="Show full year"
                >
                  <ChevronRight size={16} />
                </button>
              )}
              {range === "year" && (
                <button
                  type="button"
                  className="heatmap-nav"
                  onClick={() => setRange("four")}
                  aria-label="Show the last four months"
                  title="Show last four months"
                >
                  <ChevronLeft size={16} />
                </button>
              )}
            </div>
          </div>
          <Heatmap
            data={activity.data.heatmap}
            onSelectDay={setSelectedDay}
          />
        </motion.section>

        <motion.div
          className="home-stats"
          custom={1}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="home-stat">
            <Target size={13} className="home-stat-icon" aria-hidden="true" />
            <span>Focus average</span>
            <strong>
              <CountUp
                value={summary.avg_focus_minutes / 60}
                decimals={1}
                suffix="h"
              />
            </strong>
            <em>per calendar day</em>
          </div>
          <div className="home-stat">
            <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
            <span>Most used app</span>
            <strong>{topApp?.app_name ?? "—"}</strong>
            <em>{topApp ? `${formatMinutes(topApp.minutes)} per day` : "no data"}</em>
          </div>
          <div className="home-stat">
            <Timer size={13} className="home-stat-icon" aria-hidden="true" />
            <span>Focus {focusLabel}</span>
            <strong>
              <CountUp value={activity.data.stats.focus_minutes / 60} suffix="h" />
            </strong>
            <em>deep work</em>
          </div>
          <div className="home-stat">
            <Film size={13} className="home-stat-icon" aria-hidden="true" />
            <span>Reels scrolled</span>
            <strong>
              <CountUp value={summary.total_reels} />
            </strong>
            <em>short videos</em>
          </div>
        </motion.div>

        <motion.section
          className="card"
          custom={2}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Where the time went</h2>
              <p className="card-sub">
                {showAll ? "All recorded apps" : "Top apps"} · {periodLabel}
              </p>
            </div>
            <Segmented
              options={[
                { value: "circle", label: "Circle" },
                { value: "bars", label: "Bars" },
              ]}
              value={view}
              onChange={(value) => setView(value as "bars" | "circle")}
              layoutId="home-view"
              label="App chart style"
            />
          </div>

          {apps.length === 0 ? (
            <div className="empty-app-card">
              <p>
                No app usage yet. Grant usage access on your phone to see where
                the time goes.
              </p>
              <Link to="/app/setup" className="btn btn-primary">
                Set up tracking
              </Link>
            </div>
          ) : view === "circle" ? (
            <div
              className="donut-layout"
              role="img"
              aria-label={`App usage breakdown. Total app time ${formatMinutes(
                totalApps,
              )} per day.`}
            >
              <div className="donut">
                <PieChart width={300} height={300}>
                  <Pie
                    data={donutApps}
                    dataKey="minutes"
                    nameKey="app_name"
                    cx="50%"
                    cy="50%"
                    innerRadius={86}
                    outerRadius={118}
                    paddingAngle={2}
                    stroke="#171512"
                    strokeWidth={2}
                    isAnimationActive={!reduceMotion}
                    animationDuration={700}
                    activeIndex={activeSlice ?? undefined}
                    activeShape={(props: any) => (
                      <Sector {...props} outerRadius={126} />
                    )}
                    onMouseEnter={(_: unknown, index: number) =>
                      setActiveSlice(index)
                    }
                    onMouseLeave={() => setActiveSlice(null)}
                  >
                    {donutApps.map((app, index) => (
                      <Cell key={app.app_name} fill={SLICE[index % SLICE.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTip />} />
                </PieChart>
                <div className="donut-center">
                  <span className="donut-value">
                    <CountUp value={totalApps / 60} decimals={1} suffix="h" />
                  </span>
                  <span className="donut-label">app time / day</span>
                </div>
              </div>

              <ul className="donut-legend">
                {donutApps.map((app, index) => (
                  <li key={app.app_name}>
                    <span
                      className="donut-swatch"
                      style={{ background: SLICE[index % SLICE.length] }}
                    />
                    <div className="donut-legend-main">
                      <span className="donut-name">{app.app_name}</span>
                      <span className="donut-meta">{app.category}</span>
                    </div>
                    <span className="donut-time">{formatMinutes(app.minutes)}</span>
                    <span className="donut-pct">
                      {Math.round((app.minutes / Math.max(1, totalApps)) * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ul className="usage-list usage-list-wide">
              {barApps.map((app, index) => (
                <li className="usage-item" key={app.app_name}>
                  <AppIcon pkg={app.package} size={36} />
                  <div className="usage-main">
                    <div className="usage-top">
                      <span className="usage-name">{app.app_name}</span>
                      <span className="usage-time">
                        {formatMinutes(app.minutes)}/day
                      </span>
                    </div>
                    <div className="usage-bar usage-bar-lg">
                      <motion.span
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: app.minutes / maxApp }}
                        transition={{
                          duration: 0.8,
                          delay: 0.08 + index * 0.04,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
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
          <p className="chart-period-note">
            Averaged over every calendar day in the selected period, including
            days with no sync. The average-day panel below uses days with phone
            use.
          </p>
        </motion.section>

        <AverageDay />

      </div>

      {selectedDay && <DayDetail date={selectedDay} onClose={closeDay} />}
    </motion.main>
  );
}
