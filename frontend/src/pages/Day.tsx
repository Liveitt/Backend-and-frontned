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
  Film,
  MousePointerClick,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { PatternPanel } from "../components/PatternPanel";
import { AppIcon } from "../components/AppIcon";
import { ForecastCard, trailingAverage } from "../components/Forecast";
import { ClockDial, HourBars, ShareDonut, StatRing } from "../components/AvgView";
import { CategoryBreakdown } from "../components/CategoryBreakdown";
import { CountUp } from "../components/CountUp";
import { SoonTag } from "../components/SoonTag";
import { PageSkeleton, ErrorState } from "../components/States";
import { WaitingHero } from "./Setup";
import { useApi } from "../hooks";
import { useExtensionSync } from "../extension";
import type { BrowserReport, ReportResponse } from "../types";
import {
  formatMinutes,
  formatMinutesWords,
  formatNumber,
  localTodayIso,
} from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 11 };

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
  const [showAll, setShowAll] = useState(false);
  const report = useApi<ReportResponse>("/report?days=1");
  const browserReport = useApi<BrowserReport>("/browser?days=1");
  useExtensionSync(browserReport.reload);
  // Projections need a run of past days; the one-day reports above only hold
  // today, which made the forecast just repeat today's value.
  const phoneTrend = useApi<ReportResponse>(
    "/report?days=30&exclude_today=1",
  );
  const browserTrend = useApi<BrowserReport>(
    "/browser?days=30&exclude_today=1",
  );
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();

  if (report.error && !report.data) {
    return <ErrorState message={report.error} onRetry={report.reload} />;
  }
  if (!report.data) {
    return <PageSkeleton />;
  }

  const data = report.data;
  // A desktop focus timer session creates a DailyStat with focus_minutes > 0,
  // which makes /api/report return has_data=true even with zero phone usage.
  // Gate the Android phone view on actual phone usage so desktop focus blocks
  // never hide laptop browsing analytics.
  const phoneHasData =
    data.has_data &&
    (data.summary.total_phone_minutes > 0 || data.apps.length > 0);
  const header = (
    <PageHeader
      eyebrow={`Today · ${new Date().toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
      })}`}
      title="Today"
      subtitle={
        phoneHasData
          ? "Today's usage — app time, reels, opens and the hours you used most."
          : "Today's browsing — minutes and check-ins per site, hostnames only."
      }
    />
  );
  const bTodayData = browserReport.data;
  const bTrend = browserTrend.data;
  // No rows today but completed history exists: show the trend report
  // instead of the "waiting for first sync" screen.
  const bdata = bTodayData?.has_data
    ? bTodayData
    : bTrend?.has_data
      ? bTrend
      : bTodayData;
  // An exclude_today trend response with has_data=false is an empty shell:
  // it still carries zeroed summary/domains/patterns, so only trust it when
  // it actually has completed days. Otherwise the browser-only view falls
  // back to today's report.
  const bTrendData = bTrend?.has_data ? bTrend : null;
  const bToday = bTrendData?.today ?? localTodayIso();
  const bProjection = trailingAverage(
    bTrendData?.daily ?? [],
    (d) => d.minutes,
    bToday,
  );
  const bTrendSummary = bTrendData?.summary;
  const bWindow = bTrendData ?? bdata;
  const bAvgSites = (bWindow?.domains ?? []).slice(0, 5);
  // Trend requests exclude today, so these averages already describe
  // completed days only.
  const bRows = (bTrendData?.domains ?? []).slice(0, 3).map((site) => ({
    name: site.label || site.domain,
    detail:
      site.active_days > 0
        ? `used ${site.active_days} of the last ${bTrendData?.days ?? 30} days`
        : "no completed days yet",
    predictedMinutes: site.avg_minutes,
  }));
  const bSummary = bdata?.summary;
  const bPeakHour = (bdata?.hourly ?? []).reduce(
    (best, h) => (h.minutes > best.minutes ? h : best),
    { hour: 0, minutes: 0 },
  );
  const bPeakLabel =
    bPeakHour.minutes > 0
      ? `${String(bPeakHour.hour).padStart(2, "0")}:00`
      : null;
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
      text: `You scroll about ${formatNumber(summary.avg_reels)} reels a day, ${formatNumber(summary.total_reels)} in ${summary.period_days} ${
        summary.period_days === 1 ? "day" : "days"
      }.${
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

  const pTrend = phoneTrend.data;
  const pTrendData =
    pTrend?.has_data &&
    (pTrend.summary.total_phone_minutes > 0 || pTrend.apps.length > 0)
      ? pTrend
      : null;
  const pToday = pTrendData?.today ?? localTodayIso();
  const phoneProjection = trailingAverage(
    pTrendData?.daily ?? [],
    (d) => d.phone,
    pToday,
  );
  const pTrendSummary = pTrendData?.summary;
  const phoneShareTotal = apps.reduce((sum, app) => sum + app.total_minutes, 0);
  const phoneShare = [
    ...apps.slice(0, 7).map((app) => ({
      name: app.app_name,
      value: app.total_minutes,
      share:
        phoneShareTotal > 0
          ? (app.total_minutes / phoneShareTotal) * 100
          : 0,
      detail: `${app.share_pct}%`,
    })),
    ...(apps.length > 7
      ? [
          {
            name: "others",
            value: apps
              .slice(7)
              .reduce((sum, app) => sum + app.total_minutes, 0),
            share:
              phoneShareTotal > 0
                ? (apps
                    .slice(7)
                    .reduce((sum, app) => sum + app.total_minutes, 0) /
                    phoneShareTotal) *
                  100
                : 0,
            detail: "rest",
          },
        ]
      : []),
  ];
  const peakHourVal = Math.max(0, ...hours.map((h) => h.avg_minutes));
  const phoneRows = (pTrendData?.apps ?? []).slice(0, 3).map((app) => ({
    name: app.app_name,
    detail:
      app.active_days > 0
        ? `used ${app.active_days} of the last ${pTrendData?.days ?? 30} days`
        : "no completed days yet",
    predictedMinutes: app.avg_minutes,
  }));
  const peakHourLabel =
    summary.peak_hour != null
      ? `${String(summary.peak_hour).padStart(2, "0")}:00`
      : null;

  if (!phoneHasData && !browserReport.data) {
    if (browserReport.error) {
      return (
        <ErrorState
          message={browserReport.error}
          onRetry={browserReport.reload}
        />
      );
    }
    if (browserReport.loading) return <PageSkeleton />;
  }
  // If today has no rows yet, wait for the 30-day trend before falling back to
  // the "waiting for first sync" screen so existing history does not flash empty.
  if (
    !phoneHasData &&
    !browserReport.data?.has_data &&
    !bTrend &&
    browserTrend.loading
  ) {
    return <PageSkeleton />;
  }

  if (
    !phoneHasData &&
    !browserReport.data?.has_data &&
    !bTrend?.has_data
  ) {
    // The phone report loaded (its errors are handled above), so an empty
    // page here with a failed browser fetch is a connection problem, not
    // "nothing synced yet".
    const browserFailed = Boolean(browserReport.error) && !browserReport.data;
    return (
      <motion.main className="page">
        {header}

        <div className="home-stack">
          <WaitingHero
            icon={<CalendarDays size={22} />}
            eyebrow={browserFailed ? "CONNECTION PROBLEM" : "WAITING FOR FIRST SYNC"}
            title={
              browserFailed
                ? "Couldn't load your day report"
                : "Your first day report is on its way"
            }
            body={
              browserFailed
                ? "Liveit couldn't reach the server just now. Check your connection and reload this page — your saved reports are untouched."
                : "This page stays quiet until the browser extension syncs a day. Then it shows your average browsing day at a glance."
            }
            points={
              browserFailed
                ? [
                    "Your saved browser days appear here once loaded",
                    "Nothing is lost while the connection is down",
                    "Reload to try again",
                  ]
                : [
                    "Average browsing across 24 hours — first visit, busy hours, peak time",
                    "First-visit and last-visit rhythm, with visits per day",
                    "Per-site daily time, categories and weekday rhythm",
                  ]
            }
          />
        </div>
      </motion.main>
    );
  }

  if (!phoneHasData) {
    const bTotal = bSummary?.total_minutes ?? 0;
    const bShareDay = (bdata?.summary?.active_daily_avg_minutes ?? 0) / 14.4;
    const bShare = bTotal > 0 ? (bdata?.domains ?? []).slice(0, 7).map((site) => ({
      name: site.label || site.domain,
      value: site.minutes,
      share: (site.minutes / bTotal) * 100,
      detail: `${Math.round((site.minutes / Math.max(1, bTotal)) * 100)}%`,
    })) : [];
    const bRest = (bdata?.domains ?? []).slice(7);
    const bRestMinutes = bRest.reduce((sum, s) => sum + s.minutes, 0);
    if (bRest.length > 0) {
      bShare.push({
        name: "others",
        value: bRestMinutes,
        share: (bRestMinutes / Math.max(1, bTotal)) * 100,
        detail: `${Math.round((bRestMinutes / Math.max(1, bTotal)) * 100)}%`,
      });
    }
    return (
      <motion.main className="page">
        {header}
        <div className="home-stack">
          <div className="avg-hero-block">
            <span className="avg-hero-eyebrow">Screen time · hostnames only</span>
            <h1 className="avg-title">
              Your laptop took <em>{formatMinutesWords(bSummary?.active_daily_avg_minutes ?? 0)}</em> of 24 hours.
            </h1>
            <p className="avg-sub">
              Minutes and check-ins per site, averaged across your browsing days.
            </p>
          </div>
          <div className="avg-stats">
            <StatRing
              value={`${Math.round(bShareDay)}%`}
              label="of your 24 hours"
              fraction={bShareDay / 100}
            />
            <StatRing
              value={formatNumber(bdata?.domains.length ?? 0)}
              label="sites tracked"
              // No honest ratio exists for "sites tracked" (and none for
              // the peak hour below): an always-full or fake-85% arc reads
              // as a metric. These render as neutral stat chips instead.
              fraction={0}
              accent
            />
            <StatRing
              value={bPeakLabel ?? "—"}
              label="busiest hour"
              fraction={0}
            />
          </div>
          <div className="avg-trio">
            <section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Share by site</h2>
                  <p className="card-sub">Where the {formatMinutes(bTotal)} went</p>
                </div>
              </div>
              <ShareDonut
                items={bShare}
                total={formatMinutes(bTotal)}
                centerLabel="browser time"
              />
            </section>
            <section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Your 24-hour dial</h2>
                  <p className="card-sub">Midnight at the top, clockwise</p>
                </div>
              </div>
              <ClockDial
                first={bSummary?.avg_first_open ?? null}
                last={bSummary?.avg_last_close ?? null}
                peak={
                bSummary?.session_count ? bSummary.peak_hour ?? null : null
              }
                note="The dot marks your busiest hour. The arc covers your usual active window."
              />
            </section>
            <section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Minutes by hour</h2>
                  <p className="card-sub">
                    {bPeakLabel
                      ? `Everything landed in the ${bPeakLabel} hour`
                      : "No hourly pattern yet"}
                  </p>
                </div>
              </div>
              <HourBars
                values={(bdata?.hourly ?? []).map((item) => item.minutes)}
                caption={
                  bPeakLabel && bPeakHour.minutes > 0
                    ? `${bPeakLabel} · ${bPeakHour.minutes}m`
                    : "Browse to fill the hours"
                }
              />
            </section>
          </div>
          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Your average laptop day</h2>
                <p className="card-sub">
                  Averaged across{" "}
                  {bWindow?.summary?.active_days ?? 0} browsing{" "}
                  {(bWindow?.summary?.active_days ?? 0) === 1
                    ? "day"
                    : "days"}
                </p>
              </div>
              <Link to="/app/browser" className="btn">
                Full detail
              </Link>
            </div>
            <div className="forecast-total">
              <strong>
                {formatMinutes(
                  bWindow?.summary?.active_daily_avg_minutes ?? 0,
                )}
              </strong>
              <span>
                {/* average and total must describe the SAME window: use the
                    30-day trend once it has completed days, otherwise today
                    only. The old code paired today's total with bTrend?.days
                    (30) and printed "45m in 30 days" for a 45-minute day. */}
                a day ·{" "}
                {formatMinutes(bWindow?.summary?.total_minutes ?? bTotal ?? 0)}{" "}
                in {bWindow?.days ?? bdata?.days ?? 1}{" "}
                {(bWindow?.days ?? bdata?.days ?? 1) === 1 ? "day" : "days"}
              </span>
            </div>
            {bAvgSites.length > 0 && (
              <ul className="rich-rows">
                {bAvgSites.map((site, index) => {
                  const max = Math.max(1, ...bAvgSites.map((s) => s.minutes));
                  const empty = site.minutes <= 0;
                  return (
                    <li
                      key={site.domain}
                      className={empty ? "rich-row is-empty" : "rich-row"}
                    >
                      <span className="rich-rank" aria-hidden="true">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="rich-body">
                        <div className="rich-row-top">
                          <span
                            className="rich-name"
                            title={site.label || site.domain}
                          >
                            {site.label || site.domain}
                          </span>
                          <span className="rich-meta">
                            <span>
                              {site.active_days} active day
                              {site.active_days === 1 ? "" : "s"}
                            </span>
                            <span>{site.share_pct}%</span>
                          </span>
                          <span className="rich-value">
                            {formatMinutes(site.minutes)}
                          </span>
                        </div>
                        <div
                          className="rich-bar"
                          role="img"
                          aria-label={`${site.label || site.domain} share`}
                        >
                          <i
                            style={{
                              transform: `scaleX(${
                                empty
                                  ? 0
                                  : Math.max(0.02, site.minutes / max)
                              })`,
                            }}
                          />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {bTrendData?.patterns && (
            <section className="card">
              <PatternPanel
                patterns={bTrendData.patterns}
                title="When you browse"
                subtitle="Your usual laptop browsing hours"
              />
            </section>
          )}
          {bTrendData && (
            <ForecastCard
              title="Tomorrow, probably"
              total={
                <CountUp value={bProjection.predicted} format={formatMinutes} />
              }
              totalSub="expected browser time"
              rows={bRows}
              chips={[
                ...(bTrendSummary?.avg_first_open
                  ? [`First visit ~${bTrendSummary.avg_first_open}`]
                  : []),
                ...(bTrendSummary?.avg_last_close
                  ? [`Last ~${bTrendSummary.avg_last_close}`]
                  : []),
                ...(bTrendSummary?.session_count &&
                bTrendSummary.peak_hour != null
                  ? [
                      `Busiest ~${String(bTrendSummary.peak_hour).padStart(2, "0")}:00`,
                    ]
                  : []),
              ]}
              note={`Based on your last ${bProjection.basis} tracked day${bProjection.basis === 1 ? "" : "s"} (today excluded).`}
            />
          )}
        </div>
      </motion.main>
    );
  }

  return (
    <motion.main
      className="page"
    >
      {header}

      <div className="home-stack">
        <div className="avg-hero-block">
          <span className="eyebrow">
            Phone time · app split <SoonTag />
          </span>
          <h1 className="avg-title">
            Your phone took{" "}
            <em>{formatMinutesWords(summary.avg_phone_minutes)}</em> of 24 hours.
          </h1>
          <p className="avg-sub">
            Minutes and check-ins per app, averaged across your tracked days.
          </p>
        </div>
        <div className="avg-stats">
          <StatRing
            value={`${summary.tracked_days} / ${summary.period_days}`}
            label="tracked days"
            fraction={
              summary.tracked_days / Math.max(1, summary.period_days)
            }
          />
          <StatRing
            value={`${summary.phone_share_pct}%`}
            label="of your 24 hours"
            fraction={summary.phone_share_pct / 100}
          />
          <StatRing
            value={formatMinutes(summary.avg_focus_app_minutes)}
            label="focus apps a day"
            fraction={Math.min(1, summary.avg_focus_app_minutes / 1440)}
            accent
          />
          <StatRing
            value={peakHourLabel ?? "—"}
            label="busiest hour"
            fraction={0}
          />
        </div>
        <div className="avg-trio">
          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Share by app</h2>
                <p className="card-sub">Where the {formatMinutes(phoneShareTotal / Math.max(1, summary.tracked_days))} went</p>
              </div>
            </div>
            <ShareDonut
              items={phoneShare}
              total={formatMinutes(
                phoneShareTotal / Math.max(1, summary.tracked_days),
              )}
              centerLabel="app time / day"
            />
          </section>
          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Your 24-hour dial</h2>
                <p className="card-sub">Midnight at the top, clockwise</p>
              </div>
            </div>
            <ClockDial
              first={summary.avg_first_open}
              last={summary.avg_last_close}
              peak={
                summary.total_sessions > 0 ? summary.peak_hour : null
              }
              note="The dot marks your busiest hour. The arc covers your usual active window."
            />
          </section>
          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Minutes by hour</h2>
                <p className="card-sub">
                  {peakHourLabel
                    ? `Everything peaks at ${peakHourLabel}`
                    : "No hourly pattern yet"}
                </p>
              </div>
            </div>
            <HourBars
              values={hours.map((h) => h.avg_minutes)}
              caption={
                peakHourLabel
                  ? `${peakHourLabel} · ${Math.round(peakHourVal)}m`
                  : "Sync a day to fill the hours"
              }
            />
          </section>
        </div>

        {pTrendData?.patterns && (
          <section className="card">
            <PatternPanel
              patterns={pTrendData.patterns}
              title="Your typical week"
              subtitle="Average weekday and hour, with consistency and streaks"
            />
          </section>
        )}

        {pTrendData && (
          <ForecastCard
            title="Tomorrow, probably"
            total={
              <CountUp value={phoneProjection.predicted} format={formatMinutes} />
            }
            totalSub="expected screen time"
            rows={phoneRows}
            chips={[
              ...(pTrendSummary?.avg_first_open
                ? [`First use ~${pTrendSummary.avg_first_open}`]
                : []),
              ...(pTrendSummary?.avg_last_close
                ? [`Last ~${pTrendSummary.avg_last_close}`]
                : []),
              ...(pTrendSummary?.total_sessions &&
              pTrendSummary.peak_hour != null
                ? [
                    `Busiest ~${String(pTrendSummary.peak_hour).padStart(2, "0")}:00`,
                  ]
                : []),
            ]}
            note={`Based on your last ${phoneProjection.basis} tracked day${phoneProjection.basis === 1 ? "" : "s"} (today excluded).`}
          />
        )}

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
              <span className="badge">{apps.length} {apps.length === 1 ? "app" : "apps"}</span>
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
                          transform: `scaleX(${Math.min(1, Math.max(0.02, app.share_pct / 100))})`,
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
                No app rows yet. App rows arrive with the Android app.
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
                {formatNumber(summary.total_reels)} in {summary.period_days}{" "}
                {summary.period_days === 1 ? "day" : "days"}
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
                {formatNumber(summary.total_opens)} in {summary.period_days}{" "}
                {summary.period_days === 1 ? "day" : "days"}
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
                    <Tooltip
                      content={<ReportTip />}
                      cursor={{ fill: "rgba(255, 245, 232, 0.04)" }}
                    />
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
