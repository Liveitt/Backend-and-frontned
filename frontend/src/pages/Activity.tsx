import { useEffect, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChevronRight,
  Clock3,
  Film,
  MousePointerClick,
  Timer,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { Heatmap } from "../components/Heatmap";
import { AppIcon } from "../components/AppIcon";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import type { ActivityResponse, AppAnalysis, AppsOverview, Range } from "../types";
import { formatMinutes, formatNumber, longDate } from "../utils";

const axisTick = { fill: "#8a8a90", fontSize: 10.5 };

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}`;
}

function Tip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const title =
    typeof label === "number" ? `${hourLabel(label)}:00` : String(label);
  return (
    <div className="chart-tip">
      <strong>{title}</strong>
      {payload.map((item: any) => {
        const count =
          item.dataKey === "opens" ||
          item.dataKey === "count" ||
          item.dataKey === "reels";
        return (
          <span key={item.dataKey}>
            <i style={{ background: item.color ?? item.stroke ?? "#8a8a90" }} />
            {item.name}: {count ? formatNumber(item.value) : formatMinutes(item.value)}
          </span>
        );
      })}
    </div>
  );
}

function AnalysisChart({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`analysis-chart ${className}`}>
      <div className="analysis-chart-head">
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
      <div className="analysis-chart-body">{children}</div>
    </div>
  );
}

function AnalysisBlock({ data }: { data: AppAnalysis }) {
  const summary = data.summary;
  return (
    <div className="analysis">
      <div className="analysis-stats">
        <div>
          <span>Total time</span>
          <strong>{formatMinutes(summary.total_minutes)}</strong>
        </div>
        <div>
          <span>Opens</span>
          <strong>{formatNumber(summary.opens)}</strong>
        </div>
        <div>
          <span>Clicks</span>
          <strong>{formatNumber(summary.touches)}</strong>
        </div>
        <div>
          <span>Avg session</span>
          <strong>{formatMinutes(summary.avg_session_minutes)}</strong>
        </div>
        <div>
          <span>Longest</span>
          <strong>{formatMinutes(summary.longest_session_minutes)}</strong>
        </div>
        <div>
          <span>Last closed</span>
          <strong className="sm">{dateTime(summary.last_closed)}</strong>
        </div>
        <div>
          <span>Peak hour</span>
          <strong>{hourLabel(summary.peak_hour)}:00</strong>
        </div>
        <div>
          <span>Reels</span>
          <strong>{formatNumber(summary.reels)}</strong>
        </div>
      </div>

      <AnalysisChart
        title="Usage over time"
        subtitle={`Time and opens · last ${data.days} days`}
        className="wide"
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data.daily}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id="appDailyFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ececef" stopOpacity={0.22} />
                <stop offset="100%" stopColor="#ececef" stopOpacity={0} />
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
              minTickGap={36}
              dy={8}
            />
            <YAxis
              yAxisId="left"
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              width={36}
              tickFormatter={(value: number) => `${Math.round(value / 60)}h`}
            />
            <YAxis yAxisId="right" orientation="right" hide />
            <Tooltip content={<Tip />} />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="minutes"
              name="Time"
              stroke="#ececef"
              strokeWidth={2}
              fill="url(#appDailyFill)"
              dot={false}
              isAnimationActive={false}
            />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="opens"
              name="Opens"
              stroke="#8a8a90"
              strokeWidth={1.4}
              strokeDasharray="4 4"
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </AnalysisChart>

      <div className="analysis-grid">
        <AnalysisChart title="When it opens" subtitle="Opens by hour of day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.hourly}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="18%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,255,255,0.05)"
              />
              <XAxis
                dataKey="hour"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                interval={3}
                tickFormatter={(value: number) => hourLabel(value)}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar
                dataKey="opens"
                name="Opens"
                fill="#8a8a90"
                radius={[3, 3, 1, 1]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart title="When it is used" subtitle="Minutes by hour of day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.hourly}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="18%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,255,255,0.05)"
              />
              <XAxis
                dataKey="hour"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                interval={3}
                tickFormatter={(value: number) => hourLabel(value)}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar
                dataKey="minutes"
                name="Time"
                fill="#ececef"
                radius={[3, 3, 1, 1]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="analysis-grid">
        <AnalysisChart title="By weekday" subtitle="Total time on each day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.weekdays}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="28%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,255,255,0.05)"
              />
              <XAxis
                dataKey="day"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar
                dataKey="minutes"
                name="Time"
                fill="#b8b8c0"
                radius={[4, 4, 1, 1]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart title="Session length" subtitle="How long each visit lasts">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.durations}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              barCategoryGap="28%"
            >
              <CartesianGrid
                strokeDasharray="2 7"
                vertical={false}
                stroke="rgba(255,255,255,0.05)"
              />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                dy={6}
              />
              <YAxis hide />
              <Tooltip content={<Tip />} cursor={{ fill: "rgba(255,255,255,0.04)" }} />
              <Bar
                dataKey="count"
                name="Sessions"
                fill="#6e6e73"
                radius={[4, 4, 1, 1]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="sessions-block">
        <div className="analysis-chart-head">
          <h3>Recent sessions</h3>
          <p>Opened → closed, most recent first</p>
        </div>
        <ul className="session-list">
          {data.sessions.map((session, index) => (
            <li key={`${session.start}-${index}`}>
              <span className="session-time">
                {clock(session.start)} → {clock(session.end)}
              </span>
              <span className="session-duration">
                {formatMinutes(session.minutes)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ActivityPage() {
  const [heatRange, setHeatRange] = useState<Range>("year");
  const [popularRange, setPopularRange] = useState<"week" | "month">("week");
  const [analysisDays, setAnalysisDays] = useState("30");
  const [selected, setSelected] = useState<string | null>(null);

  const overall = useApi<AppsOverview>("/apps?days=90");
  const activity = useApi<ActivityResponse>(`/activity?range=${heatRange}`);
  const overview = overall;
  const analysis = useApi<AppAnalysis>(
    selected
      ? `/apps/${encodeURIComponent(selected)}/analysis?days=${analysisDays}`
      : null,
  );

  useEffect(() => {
    if (!selected && overview.data) {
      setSelected(
        overview.data.range[0]?.package ??
          overview.data.today[0]?.package ??
          null,
      );
    }
  }, [overview.data, selected]);

  if ((overview.error && !overview.data) || (activity.error && !activity.data)) {
    return (
      <ErrorState
        message={overview.error || activity.error || "Unknown error"}
        onRetry={() => {
          overview.reload();
          activity.reload();
        }}
      />
    );
  }
  if (!overview.data || !activity.data) {
    return <PageSkeleton />;
  }

  const { today, popular } = overview.data;
  const featured = popular[popularRange];
  const todayMinutes = today.reduce((sum, app) => sum + app.minutes, 0);
  const todayOpens = today.reduce((sum, app) => sum + app.opens, 0);
  const todayTouches = today.reduce((sum, app) => sum + app.touches, 0);
  const todayReels = today.reduce((sum, app) => sum + app.reels, 0);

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
        title="Activity"
        subtitle="Every app, every open, every minute — today's usage and the patterns behind it."
      />

      <div className="home-stack">
        <motion.section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Focus map</h2>
              <p className="card-sub">One square = one day or hour</p>
            </div>
            <Segmented
              options={[
                { value: "year", label: "Year" },
                { value: "week", label: "Week" },
              ]}
              value={heatRange}
              onChange={(value) => setHeatRange(value as Range)}
              layoutId="activity-range"
              label="Heatmap range"
            />
          </div>
          <Heatmap data={activity.data.heatmap} />
        </motion.section>

        <div className="activity-top">
          <motion.section className="card popular-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Most used app</h2>
                <p className="card-sub">By screen time</p>
              </div>
              <Segmented
                options={[
                  { value: "week", label: "Week" },
                  { value: "month", label: "Month" },
                ]}
                value={popularRange}
                onChange={(value) => setPopularRange(value as "week" | "month")}
                layoutId="popular-range"
                label="Popular app range"
              />
            </div>
            {featured ? (
              <button
                type="button"
                className="popular-body"
                onClick={() => setSelected(featured.package)}
              >
                <AppIcon pkg={featured.package} size={46} />
                <div className="popular-name">
                  <strong>{featured.app_name}</strong>
                  <span>{featured.category}</span>
                </div>
                <div className="popular-stats">
                  <div>
                    <strong>{formatMinutes(featured.minutes)}</strong>
                    <span>this {popularRange}</span>
                  </div>
                  <div>
                    <strong>{featured.share}%</strong>
                    <span>of screen</span>
                  </div>
                  <div>
                    <strong>{formatMinutes(featured.avg_session_minutes)}</strong>
                    <span>avg session</span>
                  </div>
                  <div>
                    <strong>{formatNumber(featured.opens)}</strong>
                    <span>opens</span>
                  </div>
                </div>
                <ChevronRight size={17} className="popular-arrow" />
              </button>
            ) : (
              <p className="empty-note">No usage in this range.</p>
            )}
          </motion.section>

          <motion.section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Today at a glance</h2>
                <p className="card-sub">{longDate(activity.data.today.date)}</p>
              </div>
            </div>
            <div className="today-stats">
              <div>
                <Clock3 size={14} />
                <span>Screen</span>
                <strong>{formatMinutes(todayMinutes)}</strong>
              </div>
              <div>
                <MousePointerClick size={14} />
                <span>Opens</span>
                <strong>{formatNumber(todayOpens)}</strong>
              </div>
              <div>
                <Timer size={14} />
                <span>Clicks</span>
                <strong>{formatNumber(todayTouches)}</strong>
              </div>
              <div>
                <Film size={14} />
                <span>Reels</span>
                <strong>{formatNumber(todayReels)}</strong>
              </div>
            </div>
          </motion.section>
        </div>

        <motion.section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Today&apos;s usage</h2>
              <p className="card-sub">What you opened, how often, and when it closed</p>
            </div>
            <span className="badge">{today.length} apps</span>
          </div>

          <div className="table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>App</th>
                  <th>Time</th>
                  <th>Opens</th>
                  <th>Clicks</th>
                  <th>Reels</th>
                  <th>Last closed</th>
                  <th>Avg session</th>
                  <th aria-label="Analyse" />
                </tr>
              </thead>
              <tbody>
                {today.map((app) => (
                  <tr
                    key={app.package}
                    className={selected === app.package ? "selected" : ""}
                  >
                    <td>
                      <button
                        type="button"
                        className="app-cell"
                        onClick={() => setSelected(app.package)}
                      >
                        <AppIcon pkg={app.package} size={30} />
                        <span>
                          <strong>{app.app_name}</strong>
                          <em>{app.category}</em>
                        </span>
                      </button>
                    </td>
                    <td data-label="Time">{formatMinutes(app.minutes)}</td>
                    <td data-label="Opens">{formatNumber(app.opens)}</td>
                    <td data-label="Clicks">{formatNumber(app.touches)}</td>
                    <td data-label="Reels">
                      {app.reels ? formatNumber(app.reels) : "—"}
                    </td>
                    <td data-label="Last closed">{dateTime(app.last_closed)}</td>
                    <td data-label="Avg session">
                      {formatMinutes(app.avg_session_minutes)}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="row-arrow"
                        aria-label={`Analyse ${app.app_name}`}
                        onClick={() => setSelected(app.package)}
                      >
                        <ChevronRight size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {today.length === 0 && (
            <p className="empty-note">No usage recorded today.</p>
          )}
        </motion.section>

        <motion.section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">App analysis</h2>
              <p className="card-sub">
                {analysis.data
                  ? `${analysis.data.app_name} · last ${analysisDays} days`
                  : "Pick an app above"}
              </p>
            </div>
            <Segmented
              options={[
                { value: "7", label: "7D" },
                { value: "30", label: "30D" },
                { value: "90", label: "90D" },
              ]}
              value={analysisDays}
              onChange={(value) => {
                setAnalysisDays(value);
              }}
              layoutId="analysis-range"
              label="Analysis range"
            />
          </div>

          {analysis.data ? (
            <AnalysisBlock data={analysis.data} />
          ) : (
            <p className="empty-note">Select an app to see its full analysis.</p>
          )}
        </motion.section>
      </div>
    </motion.main>
  );
}
