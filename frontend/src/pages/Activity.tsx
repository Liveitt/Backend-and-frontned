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
import { CountUp } from "../components/CountUp";
import { SoonTag } from "../components/SoonTag";
import { TrackerStatus } from "../components/TrackerStatus";
import { SetupBanner, WaitingHero } from "./Setup";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import type {
  AppsOverview,
  BrowserReport,
  SetupStatus,
} from "../types";
import { formatMinutes, formatNumber, longDate, shortDate } from "../utils";

export function ActivityPage() {
  const navigate = useNavigate();
  const [popularRange, setPopularRange] = useState<"week" | "month">("week");
  const [analysisDays] = useState("30");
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
  const browserDomains = browserReport.data?.domains ?? [];
  const maxSiteMinutes = Math.max(1, ...browserDomains.map((s) => s.minutes));
  const refreshAll = () => {
    overview.reload();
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
          ? "Quick view of today's usage, top apps and site time"
          : "Detailed analysis is coming soon — today's usage stays here in the meantime."
        }
        actions={
          <Segmented
            options={[
              { value: "simple", label: "Simple" },
              { value: "detailed", label: "Detailed · soon" },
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
          error={!!setupStatus.error}
        />

        {phoneHasData && (
          <>
          <div className="activity-top">
            <motion.section className="card popular-card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">
                    {simple ? "Top App" : "Most used app"}
                  </h2>
                  <p className="card-sub">
                    {simple ? `This ${popularRange}` : "By app time"}
                  </p>
                </div>
                {simple ? (
                  overview.data ? (
                    // The detailed view gets its period totals from the
                    // analysis block; the simple view needs the same anchor.
                    <span className="badge">
                      {formatMinutes(overview.data.totals.minutes)} in 90 days
                    </span>
                  ) : null
                ) : (
                  <Segmented
                    options={[
                      { value: "week", label: "Week" },
                      { value: "month", label: "Month" },
                    ]}
                    value={popularRange}
                    onChange={(value) =>
                      setPopularRange(value as "week" | "month")
                    }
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

            </>
          )}

          {!simple && (
            <motion.section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">
                    Detailed analysis <SoonTag />
                  </h2>
                  <p className="card-sub">
                    Overall usage, categories and timelines
                  </p>
                </div>
              </div>
              <p className="empty-note">
                The detailed view is coming soon. Simple shows today&apos;s
                usage, top apps and site time in the meantime.
              </p>
            </motion.section>
          )}
        {browserReport.data?.has_data && (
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
                  {browserDomains.map((site) => {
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
                              <span
                                className="site-share-bar"
                                aria-hidden="true"
                              >
                                <span
                                  style={{
                                    transform: `scaleX(${
                                      site.minutes > 0
                                        ? Math.max(
                                            0.04,
                                            site.minutes / maxSiteMinutes,
                                          )
                                        : 0
                                    })`,
                                  }}
                                />
                              </span>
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
        {browserReport.error && !browserReport.data && (
          <motion.section className="card">
            <p className="empty-note">
              Couldn&apos;t load your browser sites — check your connection.{" "}
              <button
                type="button"
                className="btn"
                onClick={() => browserReport.reload()}
              >
                Try again
              </button>
            </p>
          </motion.section>
        )}
        {!phoneHasData &&
          (browserHasData ? (
            <SetupBanner
              title="Phone tracker is coming soon"
              body={`Laptop browsing is connected${
                browserStatus?.last_day
                  ? ` (last used ${shortDate(browserStatus.last_day)})`
                  : ""
              }. App time, focus and reels will land here as soon as the Android tracker ships.`}
              comingSoon
            />
          ) : (
            phoneWaiting
          ))}
        </div>
    </motion.main>
  );
}
