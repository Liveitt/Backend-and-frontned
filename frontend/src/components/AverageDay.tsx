import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "react-router-dom";
import { ArrowRight, Globe2 } from "lucide-react";
import { Segmented } from "./Segmented";
import { useApi } from "../hooks";
import { useExtensionSync } from "../extension";
import type { BrowserReport } from "../types";
import { formatMinutes, formatNumber } from "../utils";

function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

function AverageDayTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload ?? {};
  return (
    <div className="chart-tip">
      <strong>
        {hourLabel(label)}:00 – {hourLabel((Number(label) + 1) % 24)}:00
      </strong>
      <span>
        <i style={{ background: "#31bb57" }} /> Browsing:{" "}
        {formatMinutes(payload[0].value)}
      </span>
      {row.avg_opens > 0 && (
        <span>
          <i style={{ background: "#7a7266" }} /> {formatNumber(row.avg_opens)}{" "}
          check-ins
        </span>
      )}
      <span className="chart-tip-foot">Average per active day</span>
    </div>
  );
}

export function AverageDay() {
  const [days, setDays] = useState("30");
  const report = useApi<BrowserReport>(`/browser?days=${days}&light=1`);
  useExtensionSync(report.reload);
  const data = report.data;

  const summary = data?.summary;
  const activeDays = Math.max(1, summary?.active_days ?? 0);
  const avgMinutes = summary?.active_daily_avg_minutes ?? 0;
  const sharePct = Math.round((avgMinutes / 1440) * 100);
  const offScreen = Math.max(0, 1440 - avgMinutes);

  const hourly = useMemo(() => {
    if (!data) return [];
    return data.hourly.map((row) => ({
      hour: row.hour,
      avg_minutes: Math.round(row.minutes / activeDays),
      avg_opens: Math.round(row.opens / activeDays),
    }));
  }, [data, activeDays]);

  const peakRow = useMemo(() => {
    if (!data) return null;
    if (!data.summary.session_count) return null;
    const peak = data.summary.peak_hour;
    const row = hourly.find((item) => item.hour === peak);
    if (!row || row.avg_minutes <= 0) return null;
    return row;
  }, [data, hourly]);

  const checkInsPerDay = Math.round((summary?.opens ?? 0) / activeDays);
  const hasSessions = (summary?.session_count ?? 0) > 0;

  return (
    <section className="card average-day" id="average-day">
      <div className="card-head">
        <div>
          <span className="eyebrow">Average day</span>
          <h2 className="card-title">What a typical browsing day looks like</h2>
          <p className="card-sub">
            {data
              ? data.has_data
                ? `${data.summary.active_days} tracked ${
                    data.summary.active_days === 1 ? "day" : "days"
                  } · browsing averaged across 24 hours`
                : "No tracked days yet · fills after your first browser sync"
              : report.error
                ? "The average day couldn't be loaded"
                : report.loading
                  ? "Loading the average day…"
                  : "Waiting for the first synced day"}
          </p>
        </div>
        <div className="average-day-head-actions">
          <Segmented
            options={[
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
            ]}
            value={days}
            onChange={setDays}
            layoutId="average-day-range"
            label="Average day range"
          />
          <Link to="/app/day" className="average-day-link">
            Full report <ArrowRight size={13} />
          </Link>
        </div>
      </div>

      {!data ? (
        report.error ? (
          <p className="empty-note">
            Couldn&apos;t load the average day — check your connection.{" "}
            <button
              type="button"
              className="btn"
              onClick={() => report.reload()}
            >
              Try again
            </button>
          </p>
        ) : (
          <p className="empty-note">
            {report.loading
              ? "Loading average day…"
              : "No average day data yet."}
          </p>
        )
      ) : !data.has_data ? (
        <p className="average-day-empty">
          No browsing logged in this range yet. Install the browser extension
          and this panel fills itself after your first sync.{" "}
          <Link to="/app/extension" className="btn">
            Set up tracking
          </Link>
        </p>
      ) : (
        <>
          <div className="average-day-top">
            <div className="average-day-copy">
              <span className="average-day-kicker">ON SCREEN</span>
              <div className="average-day-big">{formatMinutes(avgMinutes)}</div>
              <p className="average-day-sub">
                {sharePct}% of a 24-hour day · browsing a day on average ·{" "}
                {formatMinutes(summary?.total_minutes ?? 0)} in {data.days}{" "}
                {data.days === 1 ? "day" : "days"}
              </p>

              <div
                className="average-day-bar"
                role="img"
                aria-label={`Average day: ${formatMinutes(
                  avgMinutes,
                )} browsing, ${formatMinutes(offScreen)} off screen`}
              >
                <span
                  className="average-day-focus"
                  style={{
                    width: `${Math.min(100, (avgMinutes / 1440) * 100)}%`,
                  }}
                />
              </div>
              <ul className="average-day-legend">
                <li>
                  <i className="focus" /> Browsing
                  <strong>{formatMinutes(avgMinutes)}</strong>
                </li>
                <li>
                  <i className="off" /> Off screen
                  <strong>{formatMinutes(offScreen)}</strong>
                </li>
              </ul>
            </div>

            <div className="average-day-facts">
              <div>
                <span>First visit</span>
                <strong>{summary?.avg_first_open ?? "—"}</strong>
                <em>average day</em>
              </div>
              <div>
                <span>Last visit</span>
                <strong>{summary?.avg_last_close ?? "—"}</strong>
                <em>average day</em>
              </div>
              <div>
                <span>Peak hour</span>
                <strong>
                  {peakRow ? `${hourLabel(peakRow.hour)}:00` : "—"}
                </strong>
                <em>
                  {peakRow
                    ? formatMinutes(peakRow.avg_minutes)
                    : "no visit times yet"}
                </em>
              </div>
              <div>
                <span>Check-ins</span>
                <strong>{formatNumber(checkInsPerDay)}</strong>
                <em>a day</em>
              </div>
              <div>
                <span>Avg visit</span>
                <strong>
                  {hasSessions
                    ? formatMinutes(summary?.avg_session_minutes ?? 0)
                    : "—"}
                </strong>
                <em>per visit</em>
              </div>
              <div>
                <span>Longest visit</span>
                <strong>
                  {hasSessions
                    ? formatMinutes(summary?.longest_session_minutes ?? 0)
                    : "—"}
                </strong>
                <em>single visit</em>
              </div>
              <div>
                <span>Best day</span>
                <strong>{summary?.best_day?.label ?? "—"}</strong>
                <em>
                  {summary?.best_day
                    ? formatMinutes(summary.best_day.minutes)
                    : "no data"}
                </em>
              </div>
              <div>
                <span>Sites</span>
                <strong>{formatNumber(data.domains.length)}</strong>
                <em>in this period</em>
              </div>
            </div>
          </div>

          <div className="average-day-chart">
            <div className="average-day-chart-head">
              <div>
                <h3>A day in 24 hours</h3>
                <p>
                  Average browsing minutes at each hour across your active
                  days.
                </p>
              </div>
              <div className="analysis-legend">
                <span>
                  <i style={{ background: "#31bb57" }} /> Browsing
                </span>
              </div>
            </div>
            <div className="average-day-chart-body">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={hourly}
                  margin={{ top: 6, right: 10, left: 4, bottom: 0 }}
                  barCategoryGap="16%"
                >
                  <CartesianGrid
                    strokeDasharray="2 7"
                    vertical={false}
                    stroke="rgba(255,255,255,0.05)"
                  />
                  <XAxis
                    dataKey="hour"
                    tick={{ fill: "#938a7d", fontSize: 10.5 }}
                    tickLine={false}
                    axisLine={false}
                    interval={2}
                    tickFormatter={(value: number) => hourLabel(value)}
                    dy={6}
                  />
                  <YAxis hide />
                  <Tooltip
                    content={<AverageDayTip />}
                    cursor={{ fill: "rgba(255,255,255,0.04)" }}
                  />
                  <Bar
                    dataKey="avg_minutes"
                    name="Browsing"
                    fill="#31bb57"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="average-day-chart-note">
              Each bar is the average minutes browsed in that hour across your
              active days. Hover a bar for the average and check-ins.
            </p>
          </div>

          <div className="average-day-breakdown">
            <div className="average-day-apps">
              <div className="average-day-section-head">
                <h3>Where the time goes</h3>
                <p>Average minutes per active day</p>
              </div>
              <ul className="average-day-app-list">
                {data.domains.slice(0, 6).map((site) => (
                  <li key={site.domain}>
                    <span
                      className="app-icon"
                      style={{ width: 28, height: 28, borderRadius: 8 }}
                    >
                      <Globe2 size={14} strokeWidth={1.8} />
                    </span>
                    <div className="average-day-app-main">
                      <div className="average-day-app-top">
                        <strong>{site.label || site.domain}</strong>
                        <span>{formatMinutes(site.avg_minutes)} / day</span>
                      </div>
                      <div className="average-day-app-bar">
                        <span
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(2, site.share_pct),
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="average-day-app-meta">
                        {site.share_pct}% of browsing
                        {site.avg_opens > 0 &&
                          ` · ${formatNumber(site.avg_opens)} check-ins/day`}
                      </div>
                    </div>
                  </li>
                ))}
                {data.domains.length === 0 && (
                  <li className="average-day-empty-row">
                    No site records yet. The list fills after a sync.
                  </li>
                )}
              </ul>
            </div>

            <div className="average-day-categories">
              <div className="average-day-section-head">
                <h3>By category</h3>
                <p>Average spread across site types</p>
              </div>
              {data.categories.length === 0 ? (
                <p className="empty-note">No category data yet.</p>
              ) : (
                <div className="category-list compact">
                  {data.categories.slice(0, 4).map((category) => (
                    <div className="category-row" key={category.category}>
                      <div className="category-head">
                        <strong>{category.category}</strong>
                        <span>{formatMinutes(category.avg_minutes)} / day</span>
                      </div>
                      <div className="category-bar">
                        <span
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(2, category.share_pct),
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="category-meta">
                        <span>{category.share_pct}% of browsing</span>
                        <span>
                          {category.domains.length}{" "}
                          {category.domains.length === 1 ? "site" : "sites"}
                        </span>
                        {category.avg_opens > 0 && (
                          <span>
                            {formatNumber(category.avg_opens)} check-ins/day
                          </span>
                        )}
                      </div>
                      <div className="category-apps">
                        {category.domains.slice(0, 6).map((domain) => (
                          <span key={domain.domain}>
                            {domain.label || domain.domain}
                          </span>
                        ))}
                        {category.domains.length > 6 && (
                          <span>+{category.domains.length - 6} more</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="average-day-note">
            Averages use the days you actually browsed, not every calendar day.
            Only site hostnames are recorded — never page content, full URLs
            or keystrokes.
          </p>
        </>
      )}
    </section>
  );
}
