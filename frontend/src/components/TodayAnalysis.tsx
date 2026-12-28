import { useState } from "react";
import { motion } from "framer-motion";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, Clock3, Globe2, Smartphone } from "lucide-react";
import { SoonTag } from "./SoonTag";
import { Link } from "react-router-dom";
import { AppIcon } from "./AppIcon";
import { CategoryBreakdown } from "./CategoryBreakdown";
import { DayDetail } from "./DayDetail";
import { useApi } from "../hooks";
import type { BrowserReport, DayDetailResponse } from "../types";
import { formatMinutes, formatNumber, longDate, pad } from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 10 };

function HourTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <strong>{`${pad(Number(label))}:00`}</strong>
      <span>
        <i style={{ background: payload[0]?.fill ?? "#b7ad9e" }} />
        {payload[0]?.name}: {formatMinutes(Number(payload[0]?.value ?? 0))}
      </span>
    </div>
  );
}

function HourChart({
  data,
  name,
}: {
  data: { hour: number; value: number }[];
  name: string;
}) {
  return (
    <div className="today-hour-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
          barCategoryGap="24%"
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
            tickFormatter={(value: number) => pad(value)}
            dy={6}
          />
          <YAxis hide />
          <Tooltip
            content={<HourTip />}
            cursor={{ fill: "rgba(233, 227, 217, 0.05)" }}
          />
          <Bar
            dataKey="value"
            name={name}
            fill="#b7ad9e"
            radius={[3, 3, 1, 1]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function PhoneToday({
  data,
  date,
}: {
  data: DayDetailResponse;
  date: string;
}) {
  const [reportOpen, setReportOpen] = useState(false);
  const { summary, apps, hourly, categories } = data;
  const topApps = apps.slice(0, 5);
  const focusShare = Math.min(100, (summary.focus_app_minutes / 1440) * 100);
  const screenShare = Math.min(
    100 - focusShare,
    (summary.screen_minutes / 1440) * 100,
  );
  const chart = hourly.map((item) => ({
    hour: item.hour,
    value: item.screen,
  }));

  return (
    <>
      <motion.section
        className="card today-analysis-card"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="card-head">
          <div>
            <h2 className="card-title">
              <Smartphone size={16} aria-hidden="true" /> Today, in detail
              <SoonTag />
            </h2>
            <p className="card-sub">
              {longDate(date)} · phone snapshot, updating as you sync
            </p>
          </div>
          <div className="today-analysis-actions">
            <span className="badge live-badge">Live today</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setReportOpen(true)}
            >
              Full day report <ArrowRight size={14} />
            </button>
          </div>
        </div>

        <div className="today-analysis-body">
          <div className="today-analysis-stats">
            <div>
              <span>Phone</span>
              <strong>{formatMinutes(summary.phone_minutes)}</strong>
            </div>
            <div>
              <span>Focus apps</span>
              <strong>{formatMinutes(summary.focus_app_minutes)}</strong>
            </div>
            <div>
              <span>Other screen</span>
              <strong>{formatMinutes(summary.screen_minutes)}</strong>
            </div>
            <div>
              <span>Focus total</span>
              <strong>{formatMinutes(summary.focus_minutes)}</strong>
            </div>
            <div>
              <span>Reels</span>
              <strong>{formatNumber(summary.reels)}</strong>
            </div>
            <div>
              <span>Opens</span>
              <strong>{formatNumber(summary.opens)}</strong>
            </div>
          </div>

          <div className="day-detail-split">
            <div
              className="day-split-bar"
              role="img"
              aria-label={`Focus apps ${formatMinutes(
                summary.focus_app_minutes,
              )}; other screen ${formatMinutes(
                summary.screen_minutes,
              )}; off screen ${formatMinutes(
                Math.max(0, 1440 - summary.phone_minutes),
              )}`}
            >
              <span className="focus" style={{ width: `${focusShare}%` }} />
              <span className="screen" style={{ width: `${screenShare}%` }} />
            </div>
            <div className="day-split-legend">
              <span>
                <i className="on" /> Focus apps{" "}
                <strong>{formatMinutes(summary.focus_app_minutes)}</strong>
              </span>
              <span>
                <i className="mid" /> Other screen{" "}
                <strong>{formatMinutes(summary.screen_minutes)}</strong>
              </span>
              <span>
                <i className="off" /> Off screen{" "}
                <strong>
                  {formatMinutes(Math.max(0, 1440 - summary.phone_minutes))}
                </strong>
              </span>
            </div>
          </div>

          <div className="today-analysis-grid">
            <div className="today-analysis-section">
              <div className="today-analysis-section-head">
                <div>
                  <h3>Hour by hour</h3>
                  <p>Phone minutes recorded at each hour today</p>
                </div>
              </div>
              <HourChart data={chart} name="Phone" />
            </div>

            <div className="today-analysis-section">
              <div className="today-analysis-section-head">
                <div>
                  <h3>Top apps today</h3>
                  <p>Minutes, opens and reels</p>
                </div>
                <span className="badge">{apps.length}</span>
              </div>
              <ul className="today-app-list">
                {topApps.map((app) => (
                  <li className="today-app-row" key={app.package}>
                    <AppIcon pkg={app.package} size={28} />
                    <div className="today-app-main">
                      <div className="today-app-top">
                        <strong>
                          {app.app_name}
                          {app.focus && <em className="focus-tag">focus</em>}
                        </strong>
                        <span className="today-app-time">
                          {formatMinutes(app.minutes)}
                        </span>
                      </div>
                      <div className="today-app-meta">
                        {app.category} · {formatNumber(app.opens)} opens
                        {app.reels > 0 &&
                          ` · ${formatNumber(app.reels)} reels`}
                      </div>
                    </div>
                  </li>
                ))}
                {topApps.length === 0 && (
                  <p className="empty-note">No app rows today yet.</p>
                )}
              </ul>
            </div>
          </div>

          <div className="today-analysis-section">
            <div className="today-analysis-section-head">
              <div>
                <h3>By category</h3>
                <p>Where today went, grouped</p>
              </div>
            </div>
            <CategoryBreakdown
              categories={categories}
              compact
              suffix=""
              perDay={false}
            />
          </div>
        </div>
      </motion.section>

      {reportOpen && (
        <DayDetail date={date} onClose={() => setReportOpen(false)} />
      )}
    </>
  );
}

function BrowserToday({
  data,
  date,
}: {
  data: BrowserReport;
  date: string;
}) {
  const summary = data.summary;
  const topSites = data.domains.slice(0, 5);
  const maxSite = Math.max(1, ...topSites.map((site) => site.minutes));
  const peak = data.hourly.reduce(
    (best, item) => (item.minutes > best.minutes ? item : best),
    { hour: 0, minutes: 0 },
  );
  const chart = data.hourly.map((item) => ({
    hour: item.hour,
    value: item.minutes,
  }));

  return (
    <motion.section
      className="card today-analysis-card"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="card-head">
        <div>
          <h2 className="card-title">
            <Globe2 size={16} aria-hidden="true" /> Today on the laptop
          </h2>
          <p className="card-sub">
            {longDate(date)} · active-tab minutes, hostnames only
          </p>
        </div>
        <div className="today-analysis-actions">
          <span className="badge">
            {data.domains.length}{" "}
            {data.domains.length === 1 ? "site" : "sites"}
          </span>
          <Link to="/app/browser" className="btn">
            Browser analysis <ArrowRight size={14} />
          </Link>
        </div>
      </div>

      <div className="today-analysis-body">
        <div className="today-analysis-stats four">
          <div>
            <span>Browser time</span>
            <strong>{formatMinutes(summary.total_minutes)}</strong>
          </div>
          <div>
            <span>Check-ins</span>
            <strong>{formatNumber(summary.opens)}</strong>
          </div>
          <div>
            <span>Sites</span>
            <strong>{data.domains.length}</strong>
          </div>
          <div>
            <span>Peak hour</span>
            <strong>
              {peak.minutes > 0 ? `${pad(peak.hour)}:00` : "—"}
            </strong>
          </div>
        </div>

        <div className="today-analysis-grid">
          <div className="today-analysis-section">
            <div className="today-analysis-section-head">
              <div>
                <h3>Hour by hour</h3>
                <p>Active-tab minutes at each hour today</p>
              </div>
            </div>
            <HourChart data={chart} name="Browser" />
          </div>

          <div className="today-analysis-section">
            <div className="today-analysis-section-head">
              <div>
                <h3>Top sites today</h3>
                <p>Minutes and check-ins</p>
              </div>
            </div>
            <ul className="today-site-list">
              {topSites.map((site) => (
                <li className="today-site-row" key={site.domain}>
                  <div className="today-site-top">
                    <span className="today-site-name">
                      {site.label || site.domain}
                    </span>
                    <span className="today-site-time">
                      {formatMinutes(site.minutes)}
                    </span>
                  </div>
                  <div className="today-site-meta">
                    {site.category} · {formatNumber(site.opens)}{" "}
                    {site.opens === 1 ? "check-in" : "check-ins"}
                  </div>
                  <div className="today-site-bar">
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
                </li>
              ))}
              {topSites.length === 0 && (
                <p className="empty-note">No site rows today yet.</p>
              )}
            </ul>
          </div>
        </div>
      </div>
    </motion.section>
  );
}

export function TodayAnalysis({ date }: { date: string }) {
  const phone = useApi<DayDetailResponse>(`/day/${date}`);
  const browser = useApi<BrowserReport>("/browser?days=1");
  const phoneData =
    phone.data?.has_data &&
    (phone.data.summary.phone_minutes > 0 || phone.data.apps.length > 0)
      ? phone.data
      : null;
  const browserData = browser.data?.has_data ? browser.data : null;
  // A failed fetch is not "no data": say so instead of implying the
  // tracker has nothing to show.
  const loadFailed =
    (!phone.data && Boolean(phone.error)) ||
    (!browser.data && Boolean(browser.error));

  if (phone.loading || browser.loading) {
    if (!phoneData && !browserData) return null;
  }

  if (!phoneData && !browserData) {
    return (
      <section className="card today-analysis-card today-analysis-empty">
        <div className="card-head">
          <div>
            <h2 className="card-title">
              <Clock3 size={16} aria-hidden="true" /> Today, in detail
            </h2>
            <p className="card-sub">{longDate(date)}</p>
          </div>
        </div>
        <div className="today-analysis-body">
          <p className="empty-note">
            {loadFailed
              ? "Couldn't load today's analysis — check your connection and try again."
              : "Nothing recorded today yet. Today's browser analysis appears here after the next sync — the period insights below cover earlier days."}
          </p>
          {loadFailed && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void phone.reload();
                void browser.reload();
              }}
            >
              Try again
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <>
      {phoneData && <PhoneToday data={phoneData} date={date} />}
      {browserData && <BrowserToday data={browserData} date={date} />}
    </>
  );
}
