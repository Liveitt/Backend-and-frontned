import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Sector,
  Tooltip,
} from "recharts";
import { ArrowRight, BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, Eye, Film, Globe2, LayoutDashboard, MousePointerClick, Target, Timer } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { Heatmap } from "../components/Heatmap";
import { PatternPanel } from "../components/PatternPanel";
import { AppIcon } from "../components/AppIcon";
import { CountUp } from "../components/CountUp";
import { DayDetail } from "../components/DayDetail";
import { AverageDay } from "../components/AverageDay";
import { DailyPlan } from "../components/DailyPlan";
import { TodayBalance } from "../components/TodayBalance";
import { WaitingHero } from "./Setup";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import { useExtensionStatus, useExtensionSync } from "../extension";
import type { ActivityResponse, AnalyticsResponse, BrowserReport, HeatCell, Heatmap as HeatmapData, PatternsResponse, Range } from "../types";
import { clientPlatform, formatMinutes, formatNumber, longDate } from "../utils";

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
  { value: "month", label: "Month" },
  { value: "four", label: "4M" },
  { value: "year", label: "Year" },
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
  const [range, setRange] = useState<Range>("month");
  const [view, setView] = useState<"bars" | "circle">("circle");
  const [showAll, setShowAll] = useState(false);
  const [activeSlice, setActiveSlice] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [simple, setSimple] = useState(() => {
    try {
      return window.localStorage.getItem("liveit.home.simple") !== "0";
    } catch {
      return true;
    }
  });
  
  const toggleView = () => {
    setSimple(!simple);
  };
  const closeDay = useCallback(() => setSelectedDay(null), []);
  const reduceMotion = useReducedMotion();
  const platform = useMemo(clientPlatform, []);
  const extension = useExtensionStatus();

  useEffect(() => {
    try {
      window.localStorage.setItem("liveit.home.simple", simple ? "1" : "0");
    } catch {
      /* private mode */
    }
  }, [simple]);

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
  // The rhythm panel only exists in the detailed view, so skip its read in
  // simple mode and save a roundtrip on the default page.
  const patterns = useApi<PatternsResponse>(simple ? null : "/patterns?days=7");
  const [bRange, setBRange] = useState<"four" | "year" | "month">("month");
  const bNow = new Date();
  const bTodayUtc = Date.UTC(
    bNow.getFullYear(),
    bNow.getMonth(),
    bNow.getDate(),
  );
  const fourStart = new Date(bNow.getFullYear(), bNow.getMonth() - 3, 1);
  const fourDays = Math.max(
    7,
    Math.floor(
      (bTodayUtc -
        Date.UTC(
          fourStart.getFullYear(),
          fourStart.getMonth(),
          fourStart.getDate(),
        )) /
        86_400_000,
    ) + 1,
  );
  const monthDays = Math.max(1, bNow.getDate());
  const yearStart = new Date(bNow.getFullYear(), 0, 1);
  const yearDays = Math.max(
    1,
    Math.floor(
      (bTodayUtc -
        Date.UTC(
          yearStart.getFullYear(),
          yearStart.getMonth(),
          yearStart.getDate(),
        )) /
        86_400_000,
    ) + 1,
  );
  const bDays =
    bRange === "year" ? yearDays : bRange === "month" ? monthDays : fourDays;
  const bLabel =
    bRange === "year"
      ? String(bNow.getFullYear())
      : bRange === "month"
        ? bNow.toLocaleDateString("en-US", { month: "long" })
        : "Last 4 months";
  const bPeriodLabel =
    bRange === "year"
      ? "this year"
      : bRange === "month"
        ? bNow.toLocaleDateString("en-US", { month: "long" })
        : "last 4 months";
  const phoneReady = !!activity.data && !!analytics.data;
  const phoneHasData =
    !!activity.data &&
    !!analytics.data &&
    (activity.data.stats.focus_minutes > 0 ||
      activity.data.today.focus_minutes > 0 ||
      analytics.data.apps.length > 0);
  // Only ask for laptop browser data when the phone has nothing to show.
  const browser = useApi<BrowserReport>(
    phoneReady && phoneHasData ? null : `/browser?days=${bDays}&light=1`,
  );
  // Pairing and the first browser sync happen after mount; refresh when the
  // extension reports that its sync finished.
  useExtensionSync(browser.reload);

  // Keep the overview live while it is open. The phone syncs in the
  // background, so returning to this tab should show the new numbers without
  // a manual reload.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      activity.reload();
      analytics.reload();
      browser.reload();
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activity.reload, analytics.reload, browser.reload]);

  const browserHasData = !!browser.data?.has_data;
  const error =
    (activity.error && !activity.data) || (analytics.error && !analytics.data);

  if (error && !browserHasData) {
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
  // The laptop view only needs /browser, so it can render while the phone
  // endpoints are still loading or when the phone has no data at all.
  if (!phoneReady && !browserHasData) {
    return <PageSkeleton />;
  }
  if (phoneReady && !phoneHasData && browser.loading && !browser.data) {
    return <PageSkeleton />;
  }

  if (!phoneHasData) {
    const bdata = browser.data;
    if (bdata?.has_data) {
      const bDaily = bdata.daily;
      const bMax = Math.max(1, ...bDaily.map((d) => d.minutes));
      const byDate = new Map(bDaily.map((d) => [d.date, d]));
      const bCells: HeatCell[] = [];
      const today = new Date(
        bNow.getFullYear(),
        bNow.getMonth(),
        bNow.getDate(),
      );
      const firstDay =
        bRange === "year"
          ? new Date(bNow.getFullYear(), 0, 1)
          : bRange === "four"
            ? fourStart
            : new Date(bNow.getFullYear(), bNow.getMonth(), 1);
      const lastDay =
        bRange === "year"
          ? new Date(bNow.getFullYear(), 11, 31)
          : new Date(bNow.getFullYear(), bNow.getMonth() + 1, 0);
      for (
        let day = new Date(firstDay);
        day <= lastDay;
        day.setDate(day.getDate() + 1)
      ) {
        const iso = day.toLocaleDateString("en-CA");
        const future = day.getTime() > today.getTime();
        const entry = future ? undefined : byDate.get(iso);
        const minutes = entry?.minutes ?? 0;
        bCells.push({
          date: iso,
          value: minutes,
          screen: 0,
          opens: entry?.opens ?? 0,
          level:
            minutes <= 0
              ? 0
              : Math.min(6, 1 + Math.round((minutes / bMax) * 5)),
          future,
        });
      }
      const bTotal = bDaily.reduce((sum, d) => sum + d.minutes, 0);
      const bHeat: HeatmapData = {
        mode: bRange,
        label: bLabel,
        unit: "day",
        days: bCells,
        hours: [],
        total_minutes: bTotal,
        start: firstDay.toLocaleDateString("en-CA"),
        end: lastDay.toLocaleDateString("en-CA"),
      };
      const bTop = bdata.domains.slice(0, 8);
      const bRest = bdata.domains.slice(8);
      const bRestMinutes = bRest.reduce((sum, s) => sum + s.minutes, 0);
      const bDonut = [
        ...bTop.map((s) => ({
          name: s.label || s.domain,
          domain: s.domain,
          category: s.category,
          minutes: s.minutes,
        })),
        ...(bRest.length
          ? [
              {
                name: "Other",
                domain: "other",
                category: `${bRest.length} more sites`,
                minutes: bRestMinutes,
              },
            ]
          : []),
      ];
      const bTopSite = bdata.domains[0];
      return (
        <motion.main className="page">
          <PageHeader
            eyebrow={longDate(
              activity.data?.today.date ??
                new Date().toISOString().slice(0, 10),
            )}
            title="Overview"
            subtitle="Your laptop browsing — minutes and check-ins per site, hostnames only."
          />

          <div className="home-stack">
            <DailyPlan />

            <motion.section
              className="card"
              custom={0}
              variants={rise}
              initial="hidden"
              animate="show"
            >
              <div className="card-head browse-head">
                <div>
                  <h2 className="card-title">
                    Browse map
                    <span className="live-pill" title="Updates automatically">
                      <i />
                      Live
                    </span>
                  </h2>
                  <p className="card-sub">
                    {bHeat.start && bHeat.end
                      ? `${new Date(`${bHeat.start}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${new Date(`${bHeat.end}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · `
                      : `${bLabel} · `}
                    {formatMinutes(bTotal)} total ·{" "}
                    {bdata.summary.active_days} active{" "}
                    {bdata.summary.active_days === 1 ? "day" : "days"}
                  </p>
                </div>
                <div className="heatmap-card-actions">
                  <Segmented
                    options={[
                      { value: "month", label: "Month" },
                      { value: "four", label: "4M" },
                      { value: "year", label: "Year" },
                    ]}
                    value={bRange}
                    onChange={(value) =>
                      setBRange(value as "four" | "year" | "month")
                    }
                    layoutId="browse-range"
                    label="Browse map range"
                  />
                  <span className="heatmap-hint" aria-hidden="true">
                    quiet
                    <span className="heatmap-scale">
                      <i style={{ background: "#282420" }} />
                      <i style={{ background: "#14462a" }} />
                      <i style={{ background: "#1a6338" }} />
                      <i style={{ background: "#239246" }} />
                      <i style={{ background: "#31bb57" }} />
                    </span>
                    deep
                  </span>
                </div>
              </div>
              <Heatmap data={bHeat} noun="browsing" remainder="" />
              {(() => {
                const best = [...bDaily].sort((a, b) => b.minutes - a.minutes)[0];
                return (
                  <div className="browse-foot">
                    {best && best.minutes > 0 ? (
                      <span>
                        Best{" "}
                        <strong>
                          {new Date(`${best.date}T12:00:00`).toLocaleDateString(
                            "en-US",
                            { weekday: "short", month: "short", day: "numeric" },
                          )}
                        </strong>{" "}
                        · {formatMinutes(best.minutes)}
                      </span>
                    ) : (
                      <span>No browsing yet — squares light up as you browse</span>
                    )}
                    <span className="sep">·</span>
                    <span>one square = one day</span>
                    <span className="browse-foot-right">
                      hover any square for detail
                    </span>
                  </div>
                );
              })()}
            </motion.section>

            <motion.div
              className="home-stats"
              custom={1}
              variants={rise}
              initial="hidden"
              animate="show"
            >
              <div className="home-stat">
                <Globe2 size={13} className="home-stat-icon" aria-hidden="true" />
                <span>Browser average</span>
                <strong>{formatMinutes(bdata.summary.active_daily_avg_minutes)}</strong>
                <em>per active day</em>
              </div>
              <div className="home-stat">
                <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
                <span>Top site</span>
                <strong
                  className="home-stat-site"
                  title={bTopSite?.label || bTopSite?.domain || undefined}
                >
                  {bTopSite?.label || bTopSite?.domain || "—"}
                </strong>
                <em>
                  {bTopSite
                    ? `${formatMinutes(bTopSite.minutes)} total`
                    : "no data"}
                </em>
              </div>
              <div className="home-stat">
                <MousePointerClick size={13} className="home-stat-icon" aria-hidden="true" />
                <span>Check-ins</span>
                <strong>{formatNumber(bdata.summary.opens)}</strong>
                <em>in this period</em>
              </div>
              <div className="home-stat">
                <CalendarDays size={13} className="home-stat-icon" aria-hidden="true" />
                <span>Active days</span>
                <strong>{bdata.summary.active_days}</strong>
                <em>with browsing</em>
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
                  <p className="card-sub">Top sites · {bPeriodLabel}</p>
                </div>
                <Link to="/app/browser" className="btn">
                  Full detail
                  <ArrowRight size={14} />
                </Link>
              </div>

              <div
                className="donut-layout"
                role="img"
                aria-label={`Site usage breakdown. Total browser time ${formatMinutes(bTotal)}.`}
              >
                <div className="donut">
                  <PieChart width={300} height={300}>
                    <Pie
                      data={bDonut}
                      dataKey="minutes"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={86}
                      outerRadius={118}
                      paddingAngle={2}
                      stroke="#171512"
                      strokeWidth={2}
                      isAnimationActive={!reduceMotion}
                      animationDuration={700}
                    >
                      {bDonut.map((site, index) => (
                        <Cell
                          key={site.domain}
                          fill={SLICE[index % SLICE.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<PieTip />} />
                  </PieChart>
                  <div className="donut-center">
                    <span className="donut-value">
                      <CountUp
                        value={bTotal / 60}
                        decimals={1}
                        suffix="h"
                      />
                    </span>
                    <span className="donut-label">browser time</span>
                  </div>
                </div>

                <ul className="donut-legend">
                  {bDonut.map((site, index) => (
                    <li key={site.domain}>
                      <span
                        className="donut-swatch"
                        style={{ background: SLICE[index % SLICE.length] }}
                      />
                      <div className="donut-legend-main">
                        <span className="donut-name">{site.name}</span>
                        <span className="donut-meta">{site.category}</span>
                      </div>
                      <div className="donut-stats">
                        <strong>{formatMinutes(site.minutes)}</strong>
                        <span className="donut-pct">
                          {Math.round(
                            (site.minutes / Math.max(1, bTotal)) * 100,
                          )}
                          %
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </motion.section>
          </div>
        </motion.main>
      );
    }
    return (
      <motion.main className="page">
        <PageHeader
          eyebrow={longDate(
            activity.data?.today.date ?? new Date().toISOString().slice(0, 10),
          )}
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
          <DailyPlan />

          <WaitingHero
            icon={<LayoutDashboard size={22} />}
            eyebrow={
              platform.isDesktop && extension.status === "installed"
                ? "BROWSER DETECTED"
                : "WAITING FOR FIRST SYNC"
            }
            title={
              platform.isDesktop && extension.status === "installed"
                ? "Your first browser sync is on its way"
                : "Your overview is taking shape"
            }
            body={
              platform.isDesktop && extension.status === "installed"
                ? "The extension is connected. Browse for a moment or open the Browser page, and your own site data appears here automatically."
                : "Nothing to chart yet — the heatmap, averages and app breakdown appear after the phone tracker syncs its first day. Laptop browsing lives on the Browser page."
            }
            points={[
              "A focus heatmap of every day, green where focus ran deep",
              "Focus average, busiest app and a 24-hour average day",
              "Where the time went — per app, per category",
            ]}
            actionLabel={
              platform.isDesktop && extension.status === "installed"
                ? "Open browser"
                : "Set up tracking"
            }
            to={
              platform.isDesktop && extension.status === "installed"
                ? "/app/browser"
                : "/app/setup"
            }
            hint={
              platform.isDesktop && extension.status === "installed"
                ? "Browsing syncs automatically."
                : "Once the first sync lands, this page fills itself."
            }
          />
        </div>
      </motion.main>
    );
  }

  if (!activity.data || !analytics.data) {
    return <PageSkeleton />;
  }

  const { apps, summary } = analytics.data;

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
        subtitle={simple 
          ? "Quick snapshot of your day - focus time and top apps" 
          : "Where the day actually goes — focus, other screen, and the apps in between."
        }
        actions={
          <>
            {!simple && (
              <Segmented
                options={RANGE_OPTIONS}
                value={range}
                onChange={(value) => setRange(value as Range)}
                layoutId="home-range"
                label="Overview range"
              />
            )}
            <button
              type="button"
              className={`btn ${!simple ? 'btn-primary' : ''}`}
              onClick={toggleView}
              aria-pressed={!simple}
              title={
                simple
                  ? "Show detailed analytics and charts"
                  : "Show simple overview"
              }
            >
              {simple ? <BarChart3 size={15} /> : <Eye size={15} />}
              {simple ? "Detailed" : "Simple"}
            </button>
          </>
        }
      />

      <div className="home-stack">
        <div className="today-grid">
          <DailyPlan />
          <TodayBalance data={activity.data} />
        </div>

        <motion.section
          className="card"
          custom={0}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">
                {simple ? "Your Focus" : "Focus map"}
              </h2>
              <p className="card-sub">
                {simple 
                  ? "Click any day to see details" 
                  : `${activity.data.heatmap.label} · ${heatUnit} · click a day for the full breakdown`
                }
              </p>
            </div>
            <div className="heatmap-card-actions">
              {!simple && (
                <span className="heatmap-hint" aria-hidden="true">
                  quiet
                  <span className="heatmap-scale">
                    <i style={{ background: "#282420" }} />
                    <i style={{ background: "#14462a" }} />
                    <i style={{ background: "#1a6338" }} />
                    <i style={{ background: "#239246" }} />
                    <i style={{ background: "#31bb57" }} />
                  </span>
                  deep
                </span>
              )}
              {!simple && range === "four" && (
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
              {!simple && range === "year" && (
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
          className={`home-stats ${simple ? 'home-stats-simple' : ''}`}
          custom={1}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="home-stat">
            <Target size={13} className="home-stat-icon" aria-hidden="true" />
            <span>{simple ? "Focus Time" : "Focus average"}</span>
            <strong>
              <CountUp
                value={summary.avg_focus_minutes / 60}
                decimals={1}
                suffix="h"
              />
            </strong>
            <em>{simple ? "daily" : "per calendar day"}</em>
          </div>
          <div className="home-stat">
            <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
            <span>{simple ? "Top App" : "Most used app"}</span>
            <strong>{topApp?.app_name ?? "—"}</strong>
            <em>{topApp ? `${formatMinutes(topApp.minutes)} per day` : "no data"}</em>
          </div>
          {!simple && (
            <>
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
            </>
          )}
        </motion.div>

        {!simple && patterns.data?.patterns && (
          <motion.section
            className="card"
            custom={2}
            variants={rise}
            initial="hidden"
            animate="show"
          >
            <PatternPanel
              patterns={patterns.data.patterns}
              compact
              title="This week's rhythm"
              subtitle="Where your attention lands by weekday and hour"
            />
          </motion.section>
        )}

        <motion.section
          className="card"
          custom={2}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">
                {simple ? "Top Apps" : "Where the time went"}
              </h2>
              <p className="card-sub">
                {simple 
                  ? `Your most used apps · ${periodLabel}`
                  : (showAll && !simple ? "All recorded apps" : "Top apps") + ` · ${periodLabel}`
                }
              </p>
            </div>
            {!simple && (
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
            )}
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
          ) : simple || view === "circle" ? (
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
              {(simple ? apps.slice(0, 5) : barApps).map((app, index) => (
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

          {!simple && apps.length > 8 && (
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
          {!simple && (
            <p className="chart-period-note">
              Averaged over every calendar day in the selected period, including
              days with no sync. The average-day panel below uses days with phone
              use.
            </p>
          )}
        </motion.section>

        {!simple && <AverageDay />}

        <div className="home-view-toggle">
          <button
            type="button"
            className="show-all"
            onClick={() => setSimple((value) => !value)}
          >
            {simple ? "Show the detailed dashboard" : "Simplify this page"}
            <ChevronDown
              size={14}
              className={simple ? "" : "flip"}
              aria-hidden="true"
            />
          </button>
        </div>

      </div>

      {selectedDay && <DayDetail date={selectedDay} onClose={closeDay} />}
    </motion.main>
  );
}
