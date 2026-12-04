import { useState } from "react";
import { motion } from "framer-motion";
import {
  Activity as ActivityIcon,
  ChevronRight,
  Clock3,
  Film,
  MousePointerClick,
  Target,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { AppIcon } from "../components/AppIcon";
import { CategoryBreakdown } from "../components/CategoryBreakdown";
import { CountUp } from "../components/CountUp";
import { AnalysisBlock } from "../components/AnalysisBlock";
import { TrackerStatus } from "../components/TrackerStatus";
import { SetupBanner, WaitingHero } from "./Setup";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import type {
  AppAnalysis,
  AppsOverview,
  BrowserReport,
  ReportResponse,
  SetupStatus,
} from "../types";
import { formatMinutes, formatNumber, longDate, shortDate } from "../utils";

export function ActivityPage() {
  const navigate = useNavigate();
  const [popularRange, setPopularRange] = useState<"week" | "month">("week");
  const [analysisDays, setAnalysisDays] = useState("30");
  const [simple, setSimple] = useState(() => {
    try {
      return window.localStorage.getItem("liveit.activity.simple") !== "0";
    } catch {
      return true;
    }
  });
  
  const setViewMode = (detailed: boolean) => {
    setSimple(!detailed);
    try {
      window.localStorage.setItem(
        "liveit.activity.simple",
        detailed ? "0" : "1",
      );
    } catch {
      /* private mode */
    }
  };
  
  const overview = useApi<AppsOverview>("/apps?days=90");
  const overall = useApi<AppAnalysis>(`/usage/analysis?days=${analysisDays}`);
  const categories = useApi<ReportResponse>(`/report?days=${analysisDays}`);
  const browserReport = useApi<BrowserReport>(
    `/browser?days=${analysisDays}`,
  );
  const setupStatus = useApi<SetupStatus>("/setup/status");

  if (overview.error && !overview.data) {
    return <ErrorState message={overview.error} onRetry={overview.reload} />;
  }
  if (!overview.data) {
    return <PageSkeleton />;
  }

  const { today, popular } = overview.data;
  const featured = popular[popularRange];
  const todayMinutes = today.reduce((sum, app) => sum + app.minutes, 0);
  const todayFocus = today.reduce(
    (sum, app) => sum + (app.focus ? app.minutes : 0),
    0,
  );
  const todayOpens = today.reduce((sum, app) => sum + app.opens, 0);
  const todayReels = today.reduce((sum, app) => sum + app.reels, 0);
  // Use the server's day, so the header and the returned rows agree even when
  // the browser's timezone differs from the backend's.
  const todayLabel = longDate(
    overview.data.end || new Date().toLocaleDateString("en-CA"),
  );
  // Any phone row in the 90-day window counts, even if today is empty or the
  // only recorded values are opens/touches with zero minutes.
  const phoneHasData =
    overview.data.range.length > 0 || overview.data.today.length > 0;

  const browserStatus = setupStatus.data?.browser;
  const browserHasData =
    !!browserReport.data?.has_data || !!browserStatus?.connected;
  const refreshAll = () => {
    overview.reload();
    overall.reload();
    categories.reload();
    browserReport.reload();
    setupStatus.reload();
  };

  const phoneWaiting = (
    <WaitingHero
      icon={<ActivityIcon size={22} />}
      eyebrow="WAITING FOR FIRST SYNC"
      title="Your activity feed is ready"
      body="Today's screen time, opens, touches and reels land here after the first tracker sync — then the overall analysis builds on top."
      points={[
        "Today's phone and focus time, top apps and usage table",
        "Overall analysis with timelines and chart-backed notes",
        "Per-app screens with hourly, weekday and visit detail",
      ]}
    />
  );

  const openApp = (pkg: string) => {
    navigate(`/app/activity/${encodeURIComponent(pkg)}`);
  };

  return (
    <motion.main
      className="page"
    >
      <PageHeader
        eyebrow={todayLabel}
        title="Activity"
        subtitle={simple 
          ? "Quick view of today's usage and top apps"
          : "Today's usage, then the overall picture. Apps you allow in focus mode count as focus, not other screen time."
        }
        actions={
          <Segmented
            options={[
              { value: "simple", label: "Simple" },
              { value: "detailed", label: "Detailed" },
            ]}
            value={simple ? "simple" : "detailed"}
            onChange={(value) => setViewMode(value === "detailed")}
            layoutId="activity-view"
            label="Activity view"
          />
        }
      />

      <div className="home-stack">
        <TrackerStatus
          status={setupStatus.data}
          onRefresh={refreshAll}
          refreshing={overview.loading || browserReport.loading}
        />

        {phoneHasData && (
          <>
          <div className="activity-top">
            <motion.section className="card popular-card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">{simple ? "Top App" : "Most used app"}</h2>
                  <p className="card-sub">{simple ? `This ${popularRange}` : "By app time"}</p>
                </div>
                {simple ? (
                  overview.data ? (
                    // The detailed view gets its period totals from the
                    // analysis block; the simple view needs the same anchor.
                    <span className="badge">
                      {formatMinutes(overview.data.totals.minutes)} in90 days
                    </span>
                  ) : null
                ) : (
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
                )}
              </div>
              {featured ? (
                <button
                  type="button"
                  className="popular-body"
                  onClick={() => openApp(featured.package)}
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
                      <span>of app time</span>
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
                  <p className="card-sub">{todayLabel}</p>
                </div>
              </div>
              <div className="today-stats">
                <div>
                  <Clock3 size={14} />
                  <span>Phone</span>
                  <strong>
                    <CountUp value={todayMinutes / 60} decimals={1} suffix="h" />
                  </strong>
                </div>
                <div>
                  <Target size={14} />
                  <span>Focus apps</span>
                  <strong>
                    <CountUp value={todayFocus / 60} decimals={1} suffix="h" />
                  </strong>
                </div>
                <div>
                  <MousePointerClick size={14} />
                  <span>Opens</span>
                  <strong>
                    <CountUp value={todayOpens} />
                  </strong>
                </div>
                <div>
                  <Film size={14} />
                  <span>Reels</span>
                  <strong>
                    <CountUp value={todayReels} />
                  </strong>
                </div>
              </div>
            </motion.section>
          </div>

          <motion.section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Today&apos;s usage</h2>
                <p className="card-sub">
                  Tap an app to open its full analysis
                </p>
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
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {today.map((app) => (
                    <tr
                      key={app.package}
                      className="clickable"
                      onClick={() => openApp(app.package)}
                    >
                      <td>
                        <button
                          type="button"
                          className="app-cell"
                          onClick={(event) => {
                            event.stopPropagation();
                            openApp(app.package);
                          }}
                        >
                          <AppIcon pkg={app.package} size={30} />
                          <span>
                            <strong>{app.app_name}</strong>
                            <em>
                              {app.category}
                              {app.focus ? " · focus" : ""}
                            </em>
                          </span>
                        </button>
                      </td>
                      <td data-label="Time">{formatMinutes(app.minutes)}</td>
                      <td data-label="Opens">{formatNumber(app.opens)}</td>
                      <td data-label="Clicks">{formatNumber(app.touches)}</td>
                      <td data-label="Reels">
                        {app.reels ? formatNumber(app.reels) : "—"}
                      </td>
                      <td data-label="Last closed">
                        {app.last_closed
                          ? new Date(app.last_closed).toLocaleString("en-US", {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td data-label="Avg session">
                        {formatMinutes(app.avg_session_minutes)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="row-arrow"
                          aria-label={`Open ${app.app_name} analysis`}
                          onClick={(event) => {
                            event.stopPropagation();
                            openApp(app.package);
                          }}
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
                <h2 className="card-title">Overall usage</h2>
                <p className="card-sub">
                  Every app together · last {analysisDays} days
                </p>
              </div>
              {!simple && (
                <Segmented
                  options={[
                    { value: "7", label: "7D" },
                    { value: "30", label: "30D" },
                    { value: "90", label: "90D" },
                  ]}
                  value={analysisDays}
                  onChange={setAnalysisDays}
                  layoutId="overall-range"
                  label="Overall analysis range"
                />
              )}
            </div>

            {!simple && overall.data ? (
              <AnalysisBlock data={overall.data} />
            ) : !simple && overall.loading ? (
              <p className="empty-note">Loading analysis…</p>
            ) : !simple && overall.error && !overall.data ? (
              <p className="empty-note">
                Couldn&apos;t load the analysis — check your connection.{" "}
                <button
                  type="button"
                  className="btn"
                  onClick={() => overall.reload()}
                >
                  Try again
                </button>
              </p>
            ) : !simple ? (
              <p className="empty-note">No usage in this range yet.</p>
            ) : (
              <div className="simple-view-hint">
                <p>
                  <strong>Want deeper insights?</strong> Switch to “Detailed” above
                  to see usage patterns, timelines, and category breakdowns.
                </p>
              </div>
            )}
          </motion.section>

          {!simple && (
            <motion.section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">By category</h2>
                  <p className="card-sub">
                    Social, productivity, entertainment and the rest · last{" "}
                    {analysisDays} days
                  </p>
                </div>
                {categories.data && (
                  <span className="badge">
                    {categories.data.categories.length} categories
                  </span>
                )}
              </div>

              {categories.data ? (
                <CategoryBreakdown categories={categories.data.categories} />
              ) : categories.loading ? (
                <p className="empty-note">Loading categories…</p>
              ) : categories.error && !categories.data ? (
                <p className="empty-note">
                  Couldn&apos;t load categories — check your connection.{" "}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => categories.reload()}
                  >
                    Try again
                  </button>
                </p>
              ) : (
                <p className="empty-note">No category data in this range.</p>
              )}
            </motion.section>
          )}
            </>
          )}
        {!simple && browserReport.data?.has_data && (
          <motion.section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Laptop browser</h2>
                <p className="card-sub">
                  Each site, opened and closed · last {analysisDays} days
                </p>
              </div>
              <Link to="/app/browser" className="btn">
                Full detail
              </Link>
            </div>
            <div className="table-wrap">
              <table className="usage-table">
                <thead>
                  <tr>
                    <th>Site</th>
                    <th>Time</th>
                    <th>Check-ins</th>
                    <th>Days</th>
                    <th>Avg day</th>
                    <th>Last used</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {browserReport.data.domains.map((site) => {
                    const to = `/app/browser/${encodeURIComponent(site.domain)}`;
                    return (
                      <tr
                        key={site.domain}
                        className="clickable"
                        onClick={() => navigate(to)}
                      >
                        <td>
                          <button
                            type="button"
                            className="app-cell"
                            onClick={(event) => {
                              event.stopPropagation();
                              navigate(to);
                            }}
                          >
                            <span>
                              <strong>{site.label}</strong>
                              <em>{site.category}</em>
                            </span>
                          </button>
                        </td>
                        <td data-label="Time">
                          {formatMinutes(site.minutes)}
                        </td>
                        <td data-label="Check-ins">
                          {formatNumber(site.opens)}
                        </td>
                        <td data-label="Days">{site.active_days}</td>
                        <td data-label="Avg day">
                          {formatMinutes(site.avg_minutes)}
                        </td>
                        <td data-label="Last used">
                          {site.last_used
                            ? new Date(`${site.last_used}T12:00:00`).toLocaleDateString(
                                "en-US",
                                { month: "short", day: "numeric" },
                              )
                            : "—"}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="row-arrow"
                            aria-label={`Open ${site.label} analysis`}
                            onClick={(event) => {
                              event.stopPropagation();
                              navigate(to);
                            }}
                          >
                            <ChevronRight size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </motion.section>
        )}
        {!phoneHasData &&
          (browserHasData ? (
            <SetupBanner
              title="Phone tracker hasn't synced yet"
              body={`Laptop browsing is connected${
                browserStatus?.last_day
                  ? ` (last used ${shortDate(browserStatus.last_day)})`
                  : ""
              }. To fill app time, focus and reels, open the Android app, connect it with your device token, and tap Sync now.`}
              actionLabel="Connect the phone"
              to="/app/setup"
            />
          ) : (
            phoneWaiting
          ))}
        </div>
    </motion.main>
  );
}
