import { useState } from "react";
import { motion } from "framer-motion";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronDown } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { AppIcon } from "../components/AppIcon";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import type { ActivityResponse, AnalyticsResponse, Range } from "../types";
import { formatMinutes, formatNumber, longDate } from "../utils";

const SLICE = [
  "#f5f5f7",
  "#cfcfd4",
  "#9a9aa0",
  "#6e6e73",
  "#525256",
  "#3d3d41",
  "#2c2c2f",
  "#1f1f22",
  "#17171a",
];

const axisTick = { fill: "#8a8a90", fontSize: 10.5 };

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

function ChartTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <strong>{label}</strong>
      {payload.map((item: any) => (
        <span key={item.dataKey}>
          <i
            style={{
              background:
                item.dataKey === "focus" ? "#30d158" : "rgba(255,255,255,0.4)",
            }}
          />
          {item.name}: {formatMinutes(item.value)}
        </span>
      ))}
    </div>
  );
}

function PieTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  return (
    <div className="chart-tip">
      <strong>{item.name}</strong>
      <span>
        <i style={{ background: item.payload?.fill ?? "#6e6e73" }} />
        {formatMinutes(item.value)} / day · {Math.round((item.percent ?? 0) * 100)}%
      </span>
    </div>
  );
}

export function HomePage() {
  const [range, setRange] = useState<Range>("year");
  const [view, setView] = useState<"bars" | "circle">("circle");
  const [showAll, setShowAll] = useState(false);

  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1);
  const days =
    range === "year"
      ? Math.min(
          365,
          Math.max(
            7,
            Math.floor((now.getTime() - startOfYear.getTime()) / 86_400_000) + 1,
          ),
        )
      : 7;

  const activity = useApi<ActivityResponse>(`/activity?range=${range}`);
  const analytics = useApi<AnalyticsResponse>(`/analytics?days=${days}`);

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
  if (loading || !activity.data || !analytics.data) {
    return <PageSkeleton />;
  }

  const { series, apps, summary } = analytics.data;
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
  const focusLabel = range === "year" ? "this year" : "this week";

  return (
    <motion.main
      className="page"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      <PageHeader
        eyebrow={longDate(activity.data.today.date)}
        title="Overview"
        subtitle="Where the day actually goes — focus, screen, and the apps in between."
        actions={
          <Segmented
            options={[
              { value: "year", label: "Year" },
              { value: "week", label: "Week" },
            ]}
            value={range}
            onChange={(value) => setRange(value as Range)}
            layoutId="home-range"
            label="Overview range"
          />
        }
      />

      <div className="home-stack">
        <motion.div
          className="home-stats"
          custom={0}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="home-stat">
            <span>Daily average</span>
            <strong>{formatMinutes(summary.avg_focus_minutes)}</strong>
            <em>focus per day</em>
          </div>
          <div className="home-stat">
            <span>Most used app</span>
            <strong>{topApp?.app_name ?? "—"}</strong>
            <em>{topApp ? `${formatMinutes(topApp.minutes)} per day` : "no data"}</em>
          </div>
          <div className="home-stat">
            <span>Focus {focusLabel}</span>
            <strong>{formatMinutes(activity.data.stats.focus_minutes, true)}</strong>
            <em>deep work</em>
          </div>
          <div className="home-stat">
            <span>Reels scrolled</span>
            <strong>{formatNumber(summary.total_reels)}</strong>
            <em>short videos</em>
          </div>
        </motion.div>

        <motion.section
          className="card chart-card"
          custom={1}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Focus vs screen time</h2>
              <p className="card-sub">
                {range === "year" ? "This year to date" : "The last seven days"}
              </p>
            </div>
            <span className="chart-legend">
              <span>
                <i className="legend-dot focus" /> Focus
              </span>
              <span>
                <i className="legend-dot screen" /> Screen
              </span>
            </span>
          </div>
          <div
            className="chart-body chart-body-lg"
            role="img"
            aria-label={`Focus versus screen time over the last ${days} days.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={series}
                margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="homeFocusFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#30d158" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="#30d158" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="homeScreenFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#8a8a90" stopOpacity={0.1} />
                    <stop offset="100%" stopColor="#8a8a90" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="2 7"
                  vertical={false}
                  stroke="rgba(255,255,255,0.055)"
                />
                <XAxis
                  dataKey="label"
                  tick={axisTick}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={34}
                  dy={8}
                />
                <YAxis
                  tick={axisTick}
                  tickLine={false}
                  axisLine={false}
                  width={38}
                  tickFormatter={(value: number) => `${Math.round(value / 60)}h`}
                />
                <Tooltip
                  content={<ChartTip />}
                  cursor={{
                    stroke: "rgba(255,255,255,0.16)",
                    strokeDasharray: "3 3",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="screen"
                  name="Screen"
                  stroke="#8a8a90"
                  strokeWidth={1.4}
                  fill="url(#homeScreenFill)"
                  dot={false}
                  isAnimationActive={false}
                  activeDot={{
                    r: 3,
                    fill: "#0a0a0c",
                    stroke: "#fff",
                    strokeWidth: 1.5,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="focus"
                  name="Focus"
                  stroke="#30d158"
                  strokeWidth={2}
                  fill="url(#homeFocusFill)"
                  dot={false}
                  isAnimationActive={false}
                  activeDot={{
                    r: 4,
                    fill: "#30d158",
                    stroke: "#050506",
                    strokeWidth: 2,
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </motion.section>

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
                {showAll ? "All recorded apps" : "Top apps"} · last {days} days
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

          {view === "circle" ? (
            <div
              className="donut-layout"
              role="img"
              aria-label={`App usage breakdown. Total screen time ${formatMinutes(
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
                    stroke="#050506"
                    strokeWidth={2}
                    isAnimationActive={false}
                  >
                    {donutApps.map((app, index) => (
                      <Cell key={app.app_name} fill={SLICE[index % SLICE.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTip />} />
                </PieChart>
                <div className="donut-center">
                  <span className="donut-value">{formatMinutes(totalApps)}</span>
                  <span className="donut-label">screen / day</span>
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
        </motion.section>
      </div>
    </motion.main>
  );
}
