import { useState } from "react";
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
import { ArrowRight } from "lucide-react";
import { AppIcon } from "./AppIcon";
import { CategoryBreakdown } from "./CategoryBreakdown";
import { CountUp } from "./CountUp";
import { Segmented } from "./Segmented";
import { useApi } from "../hooks";
import type { ReportResponse } from "../types";
import { formatMinutes, formatNumber } from "../utils";

function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

function AverageDayTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce(
    (sum: number, item: any) => sum + (item.value || 0),
    0,
  );
  return (
    <div className="chart-tip">
      <strong>
        {hourLabel(label)}:00 – {hourLabel((Number(label) + 1) % 24)}:00
      </strong>
      {payload.map((item: any) => (
        <span key={item.dataKey}>
          <i style={{ background: item.color ?? item.fill ?? "#938a7d" }} />
          {item.name}: {formatMinutes(item.value)}
          {total > 0 ? ` · ${Math.round((item.value / total) * 100)}%` : ""}
        </span>
      ))}
      <span className="chart-tip-foot">Average per tracked day</span>
    </div>
  );
}

export function AverageDay() {
  const [days, setDays] = useState("30");
  const report = useApi<ReportResponse>(`/report?days=${days}`);
  const data = report.data;

  return (
    <section className="card average-day" id="average-day">
      <div className="card-head">
        <div>
          <span className="eyebrow">Average day</span>
          <h2 className="card-title">What a typical day looks like</h2>
          <p className="card-sub">
            {data
              ? `${data.summary.tracked_days} tracked ${
                  data.summary.tracked_days === 1 ? "day" : "days"
                } · focus and other screen split across 24 hours`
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
      ) : (
        <>
          {!data.has_data && (
            <p className="average-day-empty">
              No average day yet. The panel is ready; it fills after the tracker
              syncs a day.
            </p>
          )}
          <div className="average-day-top">
            <div className="average-day-copy">
              <span className="average-day-kicker">ON SCREEN</span>
              <div className="average-day-big">
                {formatMinutes(data.summary.avg_phone_minutes)}
              </div>
              <p className="average-day-sub">
                {data.summary.phone_share_pct}% of a 24-hour day ·{" "}
                {formatMinutes(data.summary.avg_focus_app_minutes)} in focus
                apps, {formatMinutes(data.summary.avg_screen_minutes)} other
                screen
              </p>

              <div
                className="average-day-bar"
                role="img"
                aria-label={`Average day: ${formatMinutes(
                  data.summary.avg_focus_app_minutes,
                )} in focus apps, ${formatMinutes(
                  data.summary.avg_screen_minutes,
                )} other screen, ${formatMinutes(
                  data.summary.avg_off_screen_minutes,
                )} off screen`}
              >
                <span
                  className="average-day-focus"
                  style={{
                    width: `${Math.min(
                      100,
                      (data.summary.avg_focus_app_minutes / 1440) * 100,
                    )}%`,
                  }}
                />
                <span
                  className="average-day-other"
                  style={{
                    width: `${Math.min(
                      100,
                      (data.summary.avg_screen_minutes / 1440) * 100,
                    )}%`,
                  }}
                />
              </div>
              <ul className="average-day-legend">
                <li>
                  <i className="focus" /> Focus apps
                  <strong>
                    {formatMinutes(data.summary.avg_focus_app_minutes)}
                  </strong>
                </li>
                <li>
                  <i className="other" /> Other screen
                  <strong>
                    {formatMinutes(data.summary.avg_screen_minutes)}
                  </strong>
                </li>
                <li>
                  <i className="off" /> Off screen
                  <strong>
                    {formatMinutes(data.summary.avg_off_screen_minutes)}
                  </strong>
                </li>
              </ul>
            </div>

            <div className="average-day-facts">
              <div>
                <span>First opened</span>
                <strong>{data.summary.avg_first_open ?? "—"}</strong>
                <em>average day</em>
              </div>
              <div>
                <span>Last closed</span>
                <strong>{data.summary.avg_last_close ?? "—"}</strong>
                <em>average day</em>
              </div>
              <div>
                <span>Peak hour</span>
                <strong>
                  {data.summary.peak_hour === null
                    ? "—"
                    : `${hourLabel(data.summary.peak_hour)}:00`}
                </strong>
                <em>{formatMinutes(data.summary.peak_hour_minutes)}</em>
              </div>
              <div>
                <span>Visits</span>
                <strong>{formatNumber(data.summary.avg_sessions)}</strong>
                <em>a day</em>
              </div>
              <div>
                <span>Avg visit</span>
                <strong>{formatMinutes(data.summary.avg_session_minutes)}</strong>
                <em>per open</em>
              </div>
              <div>
                <span>Apps</span>
                <strong>{formatNumber(data.summary.avg_apps_per_day)}</strong>
                <em>used a day</em>
              </div>
              <div>
                <span>Opens</span>
                <strong>{formatNumber(data.summary.avg_opens)}</strong>
                <em>a day</em>
              </div>
              <div>
                <span>Reels</span>
                <strong>{formatNumber(data.summary.avg_reels)}</strong>
                <em>a day</em>
              </div>
            </div>
          </div>

          <div className="average-day-chart">
            <div className="average-day-chart-head">
              <div>
                <h3>A day in 24 hours</h3>
                <p>
                  Average screen minutes at each hour, split into focus apps
                  and other screen.
                </p>
              </div>
              <div className="analysis-legend">
                <span>
                  <i style={{ background: "#e9e3d9" }} /> Focus apps
                </span>
                <span>
                  <i style={{ background: "#7a7266" }} /> Other screen
                </span>
              </div>
            </div>
            <div className="average-day-chart-body">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.hours}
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
                    dataKey="avg_focus"
                    name="Focus apps"
                    stackId="day"
                    fill="#e9e3d9"
                  />
                  <Bar
                    dataKey="avg_other"
                    name="Other screen"
                    stackId="day"
                    fill="#7a7266"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="average-day-chart-note">
              Each bar is the average minutes on screen in that hour. Hover a
              bar for the split. Quiet hours are time the phone stayed down.
            </p>
          </div>

          <div className="average-day-breakdown">
            <div className="average-day-apps">
              <div className="average-day-section-head">
                <h3>Where the time goes</h3>
                <p>Average minutes per tracked day</p>
              </div>
              <ul className="average-day-app-list">
                {data.apps.slice(0, 6).map((app) => (
                  <li key={app.package}>
                    <AppIcon pkg={app.package} size={28} />
                    <div className="average-day-app-main">
                      <div className="average-day-app-top">
                        <strong>
                          {app.app_name}
                          {app.focus && <em className="focus-tag">focus</em>}
                        </strong>
                        <span>{formatMinutes(app.avg_minutes)} / day</span>
                      </div>
                      <div className="average-day-app-bar">
                        <span
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(2, app.share_pct),
                            )}%`,
                          }}
                        />
                      </div>
                      <div className="average-day-app-meta">
                        {app.share_pct}% of app time
                        {app.avg_opens > 0 &&
                          ` · ${formatNumber(app.avg_opens)} opens/day`}
                      </div>
                    </div>
                  </li>
                ))}
                {data.apps.length === 0 && (
                  <li className="average-day-empty-row">
                    No app records yet. The list fills after a sync.
                  </li>
                )}
              </ul>
            </div>

            <div className="average-day-categories">
              <div className="average-day-section-head">
                <h3>By category</h3>
                <p>Average spread across app types</p>
              </div>
              <CategoryBreakdown
                categories={data.categories.slice(0, 4)}
                compact
              />
            </div>
          </div>

          <p className="average-day-note">
            Averages use the days your phone was used, not every calendar day.
            Focus apps are the ones on your focus allowlist; when the allowlist
            is empty, productive categories are used instead.
          </p>
        </>
      )}
    </section>
  );
}
