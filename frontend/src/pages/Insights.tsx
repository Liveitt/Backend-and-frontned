import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Clock3,
  Download,
  Film,
  Flame,
  Globe2,
  Monitor,
  Moon,
  MousePointerClick,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { PatternPanel } from "../components/PatternPanel";
import { AppIcon } from "../components/AppIcon";
import { CountUp } from "../components/CountUp";
import { Ring } from "../components/Ring";
import { PageSkeleton, ErrorState } from "../components/States";
import { TodayAnalysis } from "../components/TodayAnalysis";
import { TrackerStatus } from "../components/TrackerStatus";
import { SetupBanner, WaitingHero } from "./Setup";
import { useApi } from "../hooks";
import type {
  BrowserReport,
  InsightDay,
  InsightNote,
  InsightsResponse,
  SetupStatus,
} from "../types";
import { formatMinutes, formatNumber, shortDate } from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 10.5 };

/**
 * Y-axis label for a minutes value. Rounding minutes/60 to whole "h" collapsed
 * every tick below 30 to "0h" (and 31–45 to "1h"), so a short-sessions chart
 * looked flat at 0–1h. Show minutes under an hour, else one-decimal hours.
 */
const axisTime = (value: number | string) => {
  const minutes = Number(value);
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
};

function signedMinutes(value: number): string {
  if (value === 0) return "no change";
  return `${value > 0 ? "+" : "-"}${formatMinutes(Math.abs(value))}`;
}

function DeltaChip({
  pct,
  goodDirection,
  suffix = "%",
}: {
  pct: number | null;
  goodDirection: "up" | "down";
  suffix?: string;
}) {
  if (pct === null) {
    return <span className="insight-delta new">new</span>;
  }
  if (pct === 0) {
    return <span className="insight-delta flat">flat</span>;
  }
  const up = pct > 0;
  const good = goodDirection === "up" ? up : !up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`insight-delta ${good ? "good" : "bad"}`}>
      <Icon size={12} aria-hidden="true" />
      {up ? "+" : ""}
      {pct}
      {suffix}
    </span>
  );
}

function InsightsTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as InsightDay | undefined;
  if (!point) return null;
  return (
    <div className="chart-tip">
      <strong>
        {point.label} <span className="tip-muted">vs {point.previous_label}</span>
      </strong>
      <span>
        <i style={{ background: "#e9e3d9" }} /> {formatMinutes(point.phone)} phone
      </span>
      <span>
        <i style={{ background: "#30d158" }} /> {formatMinutes(point.focus)} focus
      </span>
      <span>
        <i style={{ background: "#7a7266" }} />{" "}
        {formatMinutes(point.previous_phone)} previous
      </span>
      {point.late_night > 0 && (
        <span>
          <i style={{ background: "#555046" }} /> {formatMinutes(point.late_night)}{" "}
          in the late-night window
        </span>
      )}
    </div>
  );
}

function LateTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as
    | { hour: number; minutes: number; previous_minutes: number }
    | undefined;
  if (!point) return null;
  return (
    <div className="chart-tip">
      <strong>{String(point.hour).padStart(2, "0")}:00</strong>
      <span>
        <i style={{ background: "#e9e3d9" }} /> {formatMinutes(point.minutes)}{" "}
        this period
      </span>
      <span>
        <i style={{ background: "#7a7266" }} />{" "}
        {formatMinutes(point.previous_minutes)} previous
      </span>
    </div>
  );
}

function NoteIcon({ kind }: { kind: InsightNote["kind"] }) {
  if (kind === "win") return <Trophy size={14} />;
  if (kind === "warning") return <AlertTriangle size={14} />;
  return <Sparkles size={14} />;
}

function csvCell(value: string | number | null | undefined): string {
  let text = String(value ?? "");
  // Guard spreadsheet formula injection on string cells (keep numeric values as-is).
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(data: InsightsResponse) {
  const rows: (string | number | null | undefined)[][] = [
    ["Liveit insights", `${data.start} to ${data.end}`, data.days, "days"],
    ["previous period", data.previous_start, data.previous_end, ""],
    [],
    ["metric", "current", "previous", "change_pct"],
    ["focus_score", data.summary.score, data.summary.previous_score, data.summary.score_delta_pct],
    ["phone_minutes", data.summary.phone_minutes, data.summary.previous_phone_minutes, data.summary.phone_delta_pct],
    ["focus_minutes", data.summary.focus_minutes, data.summary.previous_focus_minutes, data.summary.focus_delta_pct],
    ["reels", data.summary.reels, data.summary.previous_reels, data.summary.reels_delta_pct],
    ["opens", data.summary.opens, data.summary.previous_opens, data.summary.opens_delta_pct],
    ["other_screen_minutes", data.summary.screen_minutes, data.summary.previous_screen_minutes, data.summary.screen_delta_pct],
    ["late_night_minutes", data.summary.late_night_minutes, data.summary.previous_late_night_minutes, data.summary.late_night_delta_pct],
    [],
    ["date", "phone_minutes", "focus_minutes", "reels", "opens", "late_night_minutes", "previous_phone_minutes"],
    ...data.daily.map((day) => [
      day.date,
      day.phone,
      day.focus,
      day.reels,
      day.opens,
      day.late_night,
      day.previous_phone,
    ]),
    [],
    ["app", "package", "category", "minutes", "previous_minutes", "delta_minutes", "delta_pct", "opens", "reels", "share_pct"],
    ...data.apps.map((app) => [
      app.app_name,
      app.package,
      app.category,
      app.minutes,
      app.previous_minutes,
      app.delta_minutes,
      app.delta_pct,
      app.opens,
      app.reels,
      app.share_pct,
    ]),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `liveit-insights-${data.days}d-${data.end}.csv`;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InsightsPage() {
  const [days, setDays] = useState("7");
  const [appView, setAppView] = useState<"movers" | "used">("movers");
  const insights = useApi<InsightsResponse>(`/insights?days=${days}`);
  const browser = useApi<BrowserReport>(`/browser?days=${days}`);
  const setupStatus = useApi<SetupStatus>("/setup/status");

  const data = insights.data;
  const refreshAll = () => {
    insights.reload();
    browser.reload();
    setupStatus.reload();
  };
  const visibleApps = useMemo(() => {
    if (!data) return [];
    return [...data.apps]
      .sort((left, right) =>
        appView === "movers"
          ? Math.abs(right.delta_minutes) - Math.abs(left.delta_minutes)
          : right.minutes - left.minutes,
      )
      .slice(0, 8);
  }, [data, appView]);

  if (insights.error && !data) {
    return <ErrorState message={insights.error} onRetry={insights.reload} />;
  }
  if (!data) {
    return <PageSkeleton />;
  }

  const { summary, daily, categories, late_night, habits, insights: notes } = data;
  // A desktop focus timer session writes a DailyStat with focus_minutes > 0,
  // flipping /api/insights has_data to true even with zero phone app usage.
  // Gate the Android phone insights view on actual phone usage so desktop
  // focus blocks never hide the laptop browsing insights card.
  const phoneHasData =
    data.has_data && (summary.phone_minutes > 0 || data.apps.length > 0);
  const rangeLabel = `${shortDate(data.start)} – ${shortDate(data.end)}`;
  const scoreCopy =
    summary.score >= 75
      ? "Balanced and intentional."
      : summary.score >= 50
        ? "Steady, with room to tighten."
        : "A week to reset and protect your attention.";
  const scoreDelta =
    summary.score_delta === 0
      ? "No change from the previous period."
      : `${Math.abs(summary.score_delta)} point${
          Math.abs(summary.score_delta) === 1 ? "" : "s"
        } ${summary.score_delta > 0 ? "better" : "lower"} than the previous ${
          data.days
        } days.`;
  const ratioDelta = summary.focus_ratio_pct - summary.previous_focus_ratio_pct;
  const ratioCopy =
    ratioDelta === 0
      ? `Focus is ${summary.focus_ratio_pct}% of screen time, the same share as last period.`
      : `Focus is ${summary.focus_ratio_pct}% of screen time, ${
          ratioDelta > 0 ? "up" : "down"
        } from ${summary.previous_focus_ratio_pct}% last period.`;

  const header = (
    <PageHeader
      eyebrow={`Last ${data.days} days · ${rangeLabel}`}
      title="Insights"
      subtitle={
        phoneHasData
          ? "Week-over-week movement, late-night habits and the patterns behind your app time."
          : "Laptop browsing insights first — phone app insights are coming soon with the Android app."
      }
      actions={
        <>
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "14", label: "14D" },
              { value: "30", label: "30D" },
            ]}
            value={days}
            onChange={setDays}
            layoutId="insights-range"
            label="Insights range"
          />
          {phoneHasData && (
            <button
              type="button"
              className="btn"
              onClick={() => downloadCsv(data)}
              title="Download this period as CSV"
            >
              <Download size={14} />
              CSV
            </button>
          )}
        </>
      }
    />
  );

  if (!phoneHasData && browser.loading && !browser.data) {
    return <PageSkeleton />;
  }
  if (!phoneHasData && browser.error && !browser.data) {
    return <ErrorState message={browser.error} onRetry={browser.reload} />;
  }

  if (!phoneHasData) {
    const bdata = browser.data;
    const browserHasData = !!bdata?.has_data;
    const bSummary = bdata?.summary;
    const topSites = (bdata?.domains ?? []).slice(0, 5);
    const maxSite = Math.max(1, ...topSites.map((site) => site.minutes));
    const lastBrowser = setupStatus.data?.browser.last_day;
    const change = bSummary?.change_pct;
    const changeLabel =
      change == null ? "new" : `${change > 0 ? "+" : ""}${change}%`;

    return (
      <motion.main className="page">
        {header}
        <div className="home-stack">
          <TrackerStatus
            status={setupStatus.data}
            onRefresh={refreshAll}
            refreshing={insights.loading || browser.loading}
            error={!!setupStatus.error}
          />

          <TodayAnalysis date={data.end} />

          {browserHasData ? (
            <>
              <motion.section
                className="card browser-insight-card"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="card-head">
                  <div>
                    <h2 className="card-title">
                      <Globe2 size={15} aria-hidden="true" /> Laptop browsing
                    </h2>
                    <p className="card-sub">
                      What the browser extension recorded. Phone insights
                      arrive with the Android app.
                    </p>
                  </div>
                  <Link to="/app/browser" className="btn">
                    Full browser analysis <ChevronRight size={14} />
                  </Link>
                </div>

                <div className="browser-insight-stats">
                  <div>
                    <span>Browser time</span>
                    <strong>{formatMinutes(bSummary?.total_minutes ?? 0)}</strong>
                    <em>last {data.days} days</em>
                  </div>
                  <div>
                    <span>Per active day</span>
                    <strong>
                      {formatMinutes(bSummary?.active_daily_avg_minutes ?? 0)}
                    </strong>
                    <em>{bSummary?.active_days ?? 0} active days</em>
                  </div>
                  <div>
                    <span>Check-ins</span>
                    <strong>{formatNumber(bSummary?.opens ?? 0)}</strong>
                    <em>site visits</em>
                  </div>
                  <div>
                    <span>vs previous {data.days} days</span>
                    <strong
                      className={
                        change == null
                          ? "browser-change flat"
                          : change > 0
                            ? "browser-change up"
                            : "browser-change down"
                      }
                    >
                      {changeLabel}
                    </strong>
                    <em>
                      {formatMinutes(bSummary?.previous_total_minutes ?? 0)}{" "}
                      before
                    </em>
                  </div>
                </div>

                {topSites.length > 0 ? (
                  <ul className="browser-insight-list">
                    {topSites.map((site) => (
                      <li key={site.domain}>
                        <span className="browser-insight-icon">
                          <Globe2 size={15} aria-hidden="true" />
                        </span>
                        <div className="browser-insight-main">
                          <div className="browser-insight-row">
                            <span className="browser-insight-name">
                              {site.label || site.domain}
                            </span>
                            <span className="browser-insight-time">
                              {formatMinutes(site.minutes)}
                            </span>
                          </div>
                          <div className="browser-insight-meta">
                            {site.category} · {site.active_days} active{" "}
                            {site.active_days === 1 ? "day" : "days"} ·{" "}
                            {formatNumber(site.opens)} check-ins
                          </div>
                          <div className="browser-insight-bar">
                            <span
                              style={{
                                transform: `scaleX(${
                                  site.minutes > 0
                                    ? Math.max(0.02, site.minutes / maxSite)
                                    : 0
                                })`,
                              }}
                            />
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="empty-note">
                    No site minutes recorded in this range yet.
                  </p>
                )}
              </motion.section>

              <SetupBanner
                title="Phone insights are coming soon"
                body={`Laptop browsing is connected${
                  lastBrowser ? ` (last used ${shortDate(lastBrowser)})` : ""
                }. Focus, reels, late-night use and app movers arrive here as soon as the Android app ships.`}
                comingSoon
              />
            </>
          ) : (
            <WaitingHero
              icon={<Sparkles size={22} />}
              eyebrow="WAITING FOR FIRST SYNC"
              title="Your patterns are building"
              body="Insights compare this period with the one before it. After a few days of browser syncs, your busiest hours, site movers and focus streaks appear here."
              points={[
                "Week-over-week browser time, focus and site changes",
                "The sites that are climbing and the ones cooling down",
                "Late-night hours, focus streaks and budget wins",
              ]}
            />
          )}
        </div>
      </motion.main>
    );
  }

  return (
    <motion.main className="page">
      {header}

      <div className="home-stack">
        <TodayAnalysis date={data.end} />

        <motion.section
          className="card insight-hero"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="insight-score">
            <Ring value={summary.score} max={100} size={150} stroke={9}>
              <span className="insight-score-value">
                <CountUp value={summary.score} />
                <small>/100</small>
              </span>
              <span className="insight-score-label">focus score</span>
            </Ring>
            <div className="insight-score-copy">
              <span className="eyebrow">This period</span>
              <h2>{scoreCopy}</h2>
              <p>{scoreDelta}</p>
              <p>{ratioCopy}</p>
            </div>
          </div>

          <div className="insight-compare-grid">
            <div className="insight-compare">
              <span className="insight-compare-label">
                <Clock3 size={12} /> Phone time
              </span>
              <strong>{formatMinutes(summary.phone_minutes)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip
                  pct={summary.phone_delta_pct}
                  goodDirection="down"
                />
                <em>vs {formatMinutes(summary.previous_phone_minutes)}</em>
              </div>
            </div>
            <div className="insight-compare">
              <span className="insight-compare-label">
                <Target size={12} /> Focus time
              </span>
              <strong>{formatMinutes(summary.focus_minutes)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip
                  pct={summary.focus_delta_pct}
                  goodDirection="up"
                />
                <em>vs {formatMinutes(summary.previous_focus_minutes)}</em>
              </div>
            </div>
            <div className="insight-compare">
              <span className="insight-compare-label">
                <Film size={12} /> Reels
              </span>
              <strong>{formatNumber(summary.reels)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip pct={summary.reels_delta_pct} goodDirection="down" />
                <em>vs {formatNumber(summary.previous_reels)}</em>
              </div>
            </div>
            <div className="insight-compare">
              <span className="insight-compare-label">
                <MousePointerClick size={12} /> Opens
              </span>
              <strong>{formatNumber(summary.opens)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip pct={summary.opens_delta_pct} goodDirection="down" />
                <em>vs {formatNumber(summary.previous_opens)}</em>
              </div>
            </div>
            <div className="insight-compare">
              <span className="insight-compare-label">
                <Monitor size={12} /> Other screen
              </span>
              <strong>{formatMinutes(summary.screen_minutes)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip
                  pct={summary.screen_delta_pct}
                  goodDirection="down"
                />
                <em>vs {formatMinutes(summary.previous_screen_minutes)}</em>
              </div>
            </div>
            <div className="insight-compare">
              <span className="insight-compare-label">
                <Moon size={12} /> {late_night.label || "After 10pm"}
              </span>
              <strong>{formatMinutes(summary.late_night_minutes)}</strong>
              <div className="insight-compare-foot">
                <DeltaChip
                  pct={summary.late_night_delta_pct}
                  goodDirection="down"
                />
                <em>
                  {summary.late_night_nights}{" "}
                  {summary.late_night_nights === 1 ? "night" : "nights"}
                </em>
              </div>
            </div>
          </div>
        </motion.section>

        {notes.length > 0 && (
          <motion.section
            className="card insight-notes-card"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.05 }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">What stands out</h2>
                <p className="card-sub">
                  Plain-language signals from this period · compared with the{" "}
                  {data.days} days before
                </p>
              </div>
            </div>
            <ul className="insight-notes">
              {notes.map((note) => (
                <li className={`insight-note ${note.kind}`} key={note.title}>
                  <span className="insight-note-icon">
                    <NoteIcon kind={note.kind} />
                  </span>
                  <div>
                    <strong>{note.title}</strong>
                    <p>{note.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </motion.section>
        )}

        {data.patterns && (
          <motion.section
            className="card"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.08 }}
          >
            <PatternPanel
              patterns={data.patterns}
              title="The shape of the period"
              subtitle="Weekday and hour rhythm behind the headline numbers"
            />
          </motion.section>
        )}

        <motion.section
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.08 }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Day by day</h2>
              <p className="card-sub">
                Phone time this period against the same weekdays one period
                earlier
              </p>
            </div>
            <span className="insight-legend">
              <i className="insight-swatch current" /> this period
              <i className="insight-swatch previous" /> previous
            </span>
          </div>
          <div
            className="insight-chart"
            role="img"
            aria-label={`Daily phone time from ${data.start} to ${data.end}, compared with the previous period`}
          >
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart
                data={daily}
                margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#2a261f"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={axisTick}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={14}
                />
                <YAxis
                  tick={axisTick}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={axisTime}
                />
                <Tooltip content={<InsightsTip />} cursor={{ fill: "#24211c" }} />
                <Bar
                  dataKey="phone"
                  name="This period"
                  fill="#e9e3d9"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="previous_phone"
                  name="Previous"
                  stroke="#7a7266"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </motion.section>

        <div className="insight-grid">
          <motion.section
            className="card insight-movers"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.1 }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">Where the change came from</h2>
                <p className="card-sub">
                  {appView === "movers"
                    ? "Biggest swings against the previous period"
                    : "Most used apps this period"}
                </p>
              </div>
              <Segmented
                options={[
                  { value: "movers", label: "Movers" },
                  { value: "used", label: "Most used" },
                ]}
                value={appView}
                onChange={(value) =>
                  setAppView(value as "movers" | "used")
                }
                layoutId="insight-app-view"
                label="App ranking"
              />
            </div>
            <ul className="insight-app-list">
              {visibleApps.map((app) => (
                <li key={app.package}>
                  <Link
                    to={`/app/activity/${encodeURIComponent(app.package)}?days=${days}`}
                    className="insight-app-row"
                  >
                    <AppIcon pkg={app.package} size={32} />
                    <div className="insight-app-main">
                      <strong>{app.app_name}</strong>
                      <span>
                        {app.category} · {formatMinutes(app.minutes)} this
                        period
                      </span>
                    </div>
                    <div className="insight-app-figures">
                      <strong
                        className={
                          // More time in a focus app is a win; more time in
                          // everything else is the regression.
                          (app.focus
                            ? app.delta_minutes < 0
                            : app.delta_minutes > 0)
                            ? "bad"
                            : (app.focus
                                ? app.delta_minutes > 0
                                : app.delta_minutes < 0)
                              ? "good"
                              : ""
                        }
                      >
                        {appView === "movers"
                          ? signedMinutes(app.delta_minutes)
                          : `${formatMinutes(app.minutes)}`}
                      </strong>
                      <span>
                        {appView === "movers" && app.delta_pct !== null
                          ? `${app.delta_pct > 0 ? "+" : ""}${app.delta_pct}%`
                          : appView === "movers"
                            ? "new"
                            : `${app.share_pct}% of app time`}
                      </span>
                    </div>
                    <ChevronRight size={15} className="insight-app-arrow" />
                  </Link>
                </li>
              ))}
            </ul>
            {categories.length > 0 && (
              <div className="insight-category-strip">
                <span className="insight-category-label">Category shift</span>
                {categories.slice(0, 4).map((category) => (
                  <span
                    className={`insight-category-chip ${
                      category.delta_minutes > 0
                        ? "bad"
                        : category.delta_minutes < 0
                          ? "good"
                          : ""
                    }`}
                    key={category.category}
                  >
                    {category.category}
                    <em>{signedMinutes(category.delta_minutes)}</em>
                  </span>
                ))}
              </div>
            )}
          </motion.section>

          <motion.section
            className="card insight-late"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.12 }}
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">After hours</h2>
                <p className="card-sub">
                  Phone time between {late_night.label}
                </p>
              </div>
              <span className="badge">
                {summary.late_night_nights} night
                {summary.late_night_nights === 1 ? "" : "s"}
              </span>
            </div>

            <div className="insight-late-stats">
              <div>
                <span>This period</span>
                <strong>{formatMinutes(summary.late_night_minutes)}</strong>
              </div>
              <div>
                <span>Previous</span>
                <strong>{formatMinutes(summary.previous_late_night_minutes)}</strong>
              </div>
              <div>
                <span>Change</span>
                <strong>
                  <DeltaChip
                    pct={summary.late_night_delta_pct}
                    goodDirection="down"
                  />
                </strong>
              </div>
            </div>

            <div
              className="insight-late-chart"
              role="img"
              aria-label={`Phone use between ${late_night.label} by hour`}
            >
              <ResponsiveContainer width="100%" height={144}>
                <ComposedChart
                  data={late_night.hours}
                  margin={{ top: 4, right: 4, left: -26, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#2a261f"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="hour"
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(hour) => String(hour).padStart(2, "0")}
                  />
                  <YAxis
                    tick={axisTick}
                    tickLine={false}
                    axisLine={false}
                    width={34}
                    tickFormatter={axisTime}
                  />
                  <Tooltip content={<LateTip />} cursor={{ fill: "#24211c" }} />
                  <Bar
                    dataKey="minutes"
                    name="This period"
                    fill="#e9e3d9"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={20}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="previous_minutes"
                    name="Previous"
                    stroke="#7a7266"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {late_night.apps.length > 0 ? (
              <ul className="insight-late-apps">
                {late_night.apps.slice(0, 4).map((app) => (
                  <li key={app.package}>
                    <AppIcon pkg={app.package} size={24} />
                    <span>{app.app_name}</span>
                    <strong>{formatMinutes(app.minutes)}</strong>
                    <em>{app.nights}n</em>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-note">
                No late-night app sessions recorded in this period.
              </p>
            )}
          </motion.section>
        </div>

        <motion.section
          className="card insight-habits-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.14 }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Habit signals</h2>
              <p className="card-sub">
                Streaks, budget days and the edges of your day
              </p>
            </div>
            <span className="badge">
              longest session{" "}
              {summary.longest_session_app
                ? `${formatMinutes(summary.longest_session_minutes)} · ${summary.longest_session_app}`
                : "—"}
            </span>
          </div>
          <div className="insight-habits">
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Flame size={15} />
              </span>
              <strong>
                <CountUp value={habits.current_focus_streak} /> days
              </strong>
              <span>focus streak</span>
              <em>best {habits.longest_focus_streak} days</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Target size={15} />
              </span>
              <strong>
                {habits.under_budget_days}/
                {habits.under_budget_days + habits.over_budget_days}
              </strong>
              <span>days under budget</span>
              <em>{formatMinutes(habits.screen_budget)} daily budget</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <CalendarDays size={15} />
              </span>
              <strong>
                {habits.avg_first_open ?? "—"} – {habits.avg_last_close ?? "—"}
              </strong>
              <span>average first and last open</span>
              <em>{habits.current_budget_streak} day budget streak</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Clock3 size={15} />
              </span>
              <strong>{formatMinutes(summary.screen_minutes)}</strong>
              <span>other screen time</span>
              <em>
                {habits.over_budget_days} day
                {habits.over_budget_days === 1 ? "" : "s"} over budget
              </em>
            </div>
          </div>
        </motion.section>
      </div>
    </motion.main>
  );
}
