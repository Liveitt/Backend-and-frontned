import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import {
  ArrowRight,
  CalendarDays,
  Clock3,
  Globe2,
  Lightbulb,
  MousePointerClick,
  Target,
} from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { Heatmap } from "../components/Heatmap";
import { CountUp } from "../components/CountUp";
import { DailyPlan } from "../components/DailyPlan";
import { AverageDay } from "../components/AverageDay";
import { BrowserDayDetail } from "../components/BrowserDayDetail";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import { useExtensionSync } from "../extension";
import type {
  BrowserReport,
  HeatCell,
  Heatmap as HeatmapData,
  ProfileResponse,
} from "../types";
import { formatMinutes, formatNumber, localTodayIso, longDate } from "../utils";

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

const BROWSE_RANGES = [
  { value: "month", label: "Month" },
  { value: "four", label: "4M" },
  { value: "year", label: "Year" },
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
        {formatMinutes(item.value)} · {Math.round((item.percent ?? 0) * 100)}%
      </span>
    </div>
  );
}

export function HomePage() {
  const [bRange, setBRange] = useState<"four" | "year" | "month">("month");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  // "Today" must roll over while the page stays open: the interval refresh
  // below re-reads it, so the budget and heatmap never stay on yesterday.
  const [bNow, setBNow] = useState(() => new Date());
  const bTodayUtc = Date.UTC(
    bNow.getFullYear(),
    bNow.getMonth(),
    bNow.getDate(),
  );
  const fourStart = new Date(bNow.getFullYear(), bNow.getMonth() - 3, 1);
  const fourDays =
    Math.max(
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
    ) || 7;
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

  const browser = useApi<BrowserReport>(`/browser?days=${bDays}&light=1`);
  useExtensionSync(browser.reload);
  // The browsing budget lives on the profile; Settings edits it and this
  // card is where the person actually sees it.
  const profile = useApi<ProfileResponse>("/profile");

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      setBNow(new Date());
      browser.reload();
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [browser.reload]);

  if (browser.error && !browser.data) {
    return (
      <ErrorState
        message={browser.error}
        onRetry={() => browser.reload()}
      />
    );
  }
  if (browser.loading && !browser.data) {
    return <PageSkeleton />;
  }

  const bdata = browser.data;
  if (!bdata?.has_data) {
    return (
      <motion.main className="page">
        <PageHeader
          eyebrow={longDate(localTodayIso())}
          title="Overview"
          subtitle="Your laptop browsing, measured by hostname."
        />
        <div className="home-stack">
          <DailyPlan />
          <section className="card setup-prompt waiting-hero">
            <span className="setup-icon">
              <Globe2 size={22} />
            </span>
            <div className="setup-copy">
              <span className="eyebrow">WAITING FOR FIRST SYNC</span>
              <h2>Your browser map is taking shape</h2>
              <p>
                Install the Liveit extension, browse for a few minutes, and your
                hostnames, minutes and check-ins appear here automatically.
              </p>
              <ul className="waiting-points">
                <li>A heatmap of every browsing day, green where focus ran deep</li>
                <li>Average browsing time, busiest site and check-ins</li>
                <li>Where the time went — per site and per category</li>
              </ul>
              <div className="setup-actions">
                <Link to="/app/extension" className="btn btn-primary">
                  Install the extension
                  <ArrowRight size={14} />
                </Link>
                <span className="field-hint">
                  Browsing syncs automatically.
                </span>
              </div>
            </div>
          </section>
        </div>
      </motion.main>
    );
  }

  const bDaily = bdata.daily;
  const bMax = Math.max(1, ...bDaily.map((d) => d.minutes));
  const byDate = new Map(bDaily.map((d) => [d.date, d]));
  const bCells: HeatCell[] = [];
  // Anchor "today" to the server's date so a browser in another timezone
  // does not look up the wrong day's rows. Anchor loop bounds to local noon
  // so midnight DST spring-forward transitions cannot shift `day` to 01:00
  // and drop the final day of the month or year.
  const serverToday = bdata.today ?? localTodayIso(bNow);
  const firstDay =
    bRange === "year"
      ? new Date(bNow.getFullYear(), 0, 1, 12, 0, 0)
      : bRange === "four"
        ? new Date(fourStart.getFullYear(), fourStart.getMonth(), 1, 12, 0, 0)
        : new Date(bNow.getFullYear(), bNow.getMonth(), 1, 12, 0, 0);
  const lastDay =
    bRange === "year"
      ? new Date(bNow.getFullYear(), 11, 31, 12, 0, 0)
      : new Date(bNow.getFullYear(), bNow.getMonth() + 1, 0, 12, 0, 0);
  for (
    let day = new Date(firstDay);
    day <= lastDay;
    day.setDate(day.getDate() + 1)
  ) {
    const iso = localTodayIso(day);
    const future = iso > serverToday;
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
  // Use the report total (rounded once from exact seconds) instead of
  // re-summing rounded per-day values, which drifted from Day/Average day.
  const bTotal = bdata.summary.total_minutes;
  const bHeat: HeatmapData = {
    mode: bRange,
    label: bLabel,
    unit: "day",
    days: bCells,
    hours: [],
    total_minutes: bTotal,
    start: localTodayIso(firstDay),
    end: localTodayIso(lastDay),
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
  const best = [...bDaily].sort((a, b) => b.minutes - a.minutes)[0];
  const budget = profile.data?.screen_budget ?? 240;
  const usedToday = byDate.get(serverToday)?.minutes ?? 0;
  const overBudget = usedToday > budget;
  const budgetLeft = Math.max(0, budget - usedToday);
  const budgetNudge =
    usedToday <= 0
      ? "No browsing yet today — the budget starts with your first check-in."
      : overBudget
        ? `You're ${formatMinutes(
            usedToday - budget,
          )} over today's browsing budget. A good moment to close the tab.`
        : `${formatMinutes(budgetLeft)} left in today's browsing budget.`;

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow={longDate(localTodayIso())}
        title="Overview"
        subtitle="Your laptop browsing — minutes and check-ins per site, hostnames only."
      />

      <div className="home-stack">
        <DailyPlan />

        <motion.section
          className="card balance-card"
          custom={0}
          variants={rise}
          initial="hidden"
          animate="show"
          aria-labelledby="browse-budget-title"
        >
          <div className="card-head">
            <div>
              <h2 className="card-title" id="browse-budget-title">
                <Target size={15} aria-hidden="true" /> Today&apos;s browsing
                budget
              </h2>
              <p className="card-sub">
                The limit you set in Settings, spent so far today.
              </p>
            </div>
            <Link to="/app/settings" className="btn">
              Adjust
            </Link>
          </div>
          <div className="balance-body">
            <div className={`balance-row${overBudget ? " over" : ""}`}>
              <div className="balance-row-head">
                <span>
                  <Clock3 size={13} aria-hidden="true" /> Used today
                </span>
                <strong>
                  {formatMinutes(usedToday)} / {formatMinutes(budget)}
                </strong>
              </div>
              <div
                className="balance-bar"
                role="progressbar"
                aria-label="Daily browsing budget"
                aria-valuemin={0}
                aria-valuemax={budget}
                aria-valuenow={Math.min(usedToday, budget)}
              >
                <span
                  style={{
                    transform: `scaleX(${Math.min(
                      1,
                      Math.max(0, usedToday / Math.max(1, budget)),
                    )})`,
                  }}
                />
              </div>
              <em className={overBudget ? "balance-left over" : "balance-left"}>
                {overBudget
                  ? `${formatMinutes(usedToday - budget)} over`
                  : `${formatMinutes(budgetLeft)} left today`}
              </em>
            </div>
            <p className={`balance-nudge ${overBudget ? "warn" : "calm"}`}>
              <Lightbulb size={14} aria-hidden="true" /> {budgetNudge}
            </p>
          </div>
        </motion.section>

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
                  ? `${new Date(`${bHeat.start}T12:00:00`).toLocaleDateString(
                      "en-US",
                      { month: "short", day: "numeric" },
                    )} – ${new Date(`${bHeat.end}T12:00:00`).toLocaleDateString(
                      "en-US",
                      { month: "short", day: "numeric" },
                    )} · `
                  : `${bLabel} · `}
                {formatMinutes(bTotal)} total · {bdata.summary.active_days}{" "}
                active {bdata.summary.active_days === 1 ? "day" : "days"}
              </p>
            </div>
            <div className="heatmap-card-actions">
              <Segmented
                options={BROWSE_RANGES}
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
          <Heatmap
            data={bHeat}
            noun="browsing"
            remainder=""
            onSelectDay={setSelectedDay}
            today={serverToday}
          />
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
              hover for detail · click for the day report
            </span>
          </div>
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
            <strong>
              {formatMinutes(bdata.summary.active_daily_avg_minutes)}
            </strong>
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
              {bTopSite ? `${formatMinutes(bTopSite.minutes)} total` : "no data"}
            </em>
          </div>
          <div className="home-stat">
            <MousePointerClick
              size={13}
              className="home-stat-icon"
              aria-hidden="true"
            />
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
              <ResponsiveContainer width="100%" aspect={1}>
                <PieChart>
                  <Pie
                    data={bDonut}
                    dataKey="minutes"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius="57%"
                    outerRadius="79%"
                    paddingAngle={2}
                    stroke="#171512"
                    strokeWidth={2}
                    isAnimationActive={!reduceMotion}
                    animationDuration={700}
                  >
                    {bDonut.map((site, index) => (
                      <Cell key={site.domain} fill={SLICE[index % SLICE.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<PieTip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="donut-center">
                <span className="donut-value">
                  <CountUp value={bTotal / 60} decimals={1} suffix="h" />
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
                      {Math.round((site.minutes / Math.max(1, bTotal)) * 100)}%
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </motion.section>

        <motion.div
          custom={3}
          variants={rise}
          initial="hidden"
          animate="show"
        >
          <AverageDay />
        </motion.div>
      </div>

      {selectedDay && (
        <BrowserDayDetail
          date={selectedDay}
          report={bdata}
          onClose={() => setSelectedDay(null)}
        />
      )}
    </motion.main>
  );
}
