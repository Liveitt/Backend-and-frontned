import { type ReactNode, useMemo, useState } from "react";
import { useReducedMotion } from "framer-motion";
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
import { TrendingDown, TrendingUp } from "lucide-react";
import { CountUp } from "./CountUp";
import { PatternPanel } from "./PatternPanel";
import type { AppAnalysis } from "../types";
import { formatMinutes, formatNumber } from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 11 };

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clockFromMinute(minute: number): string {
  const safe = Math.max(0, Math.min(1440, minute));
  const hour = Math.floor(safe / 60) % 24;
  return `${String(hour).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function dayTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

function formatVisitDuration(
  minutes: number,
  seconds?: number | null,
): string {
  if (
    typeof seconds === "number" &&
    Number.isFinite(seconds) &&
    seconds > 0 &&
    seconds < 60
  ) {
    return `${Math.max(1, Math.round(seconds))}s`;
  }
  return formatMinutes(minutes);
}

function Tip({ active, payload, label, dayChart = false }: any) {
  if (!active || !payload?.length) return null;
  const title =
    typeof label === "number" ? `${hourLabel(label)}:00` : String(label);
  const point = payload[0]?.payload;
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
            <i style={{ background: item.color ?? item.stroke ?? "#938a7d" }} />
            {item.name}: {count ? formatNumber(item.value) : formatMinutes(item.value)}
          </span>
        );
      })}
      {dayChart && point?.first_open && point?.last_close && (
        <span className="chart-tip-foot">
          Opened {clock(point.first_open)} · closed {clock(point.last_close)}
        </span>
      )}
    </div>
  );
}

function AnalysisChart({
  title,
  subtitle,
  children,
  className = "",
  legend,
  note,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  className?: string;
  legend?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className={`analysis-chart ${className}`}>
      <div className="analysis-chart-head">
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
        {legend && <div className="analysis-legend">{legend}</div>}
      </div>
      <div className="analysis-chart-body">{children}</div>
      {note && <div className="analysis-chart-note">{note}</div>}
    </div>
  );
}

function SessionTimeline({
  data,
  siteMode,
}: {
  data: AppAnalysis;
  siteMode: boolean;
}) {
  const isOverall = data.package === "all";
  const firstWithSessions = data.timeline.find((day) => day.sessions.length > 0);
  const [selectedDate, setSelectedDate] = useState(
    firstWithSessions?.date ?? data.timeline[0]?.date ?? "",
  );
  const [selected, setSelected] = useState<{
    app_name: string;
    package: string;
    start: string;
    end: string;
    minutes: number;
    seconds?: number | null;
  } | null>(null);

  const day =
    data.timeline.find((item) => item.date === selectedDate) ?? data.timeline[0];

  const lanes = useMemo(() => {
    if (!day) return [];
    const grouped = new Map<
      string,
      {
        package: string;
        app_name: string;
        totalSeconds: number;
        sessions: AppAnalysis["timeline"][number]["sessions"];
      }
    >();
    for (const session of day.sessions) {
      const spanSeconds =
        typeof session.seconds === "number" && Number.isFinite(session.seconds)
          ? Math.max(0, session.seconds)
          : Math.max(0, session.minutes) * 60;
      const existing = grouped.get(session.package);
      if (existing) {
        existing.totalSeconds += spanSeconds;
        existing.sessions.push(session);
      } else {
        grouped.set(session.package, {
          package: session.package,
          app_name: session.app_name,
          totalSeconds: spanSeconds,
          sessions: [session],
        });
      }
    }
    return [...grouped.values()].sort(
      (left, right) => right.totalSeconds - left.totalSeconds,
    );
  }, [day]);

  const visibleLanes = lanes.slice(0, 6);
  const extraLanes = Math.max(0, lanes.length - visibleLanes.length);

  return (
    <div className="session-timeline">
      <div className="analysis-chart-head">
        <div>
          <h3>
            {siteMode
              ? "Site timelines"
              : isOverall
                ? "App timelines"
                : "Open and close times"}
          </h3>
          <p>
            {siteMode
              ? "When each site was on screen, day by day. Each bar is one visit."
              : "When the app was open each day. Each bar is one visit."}
          </p>
        </div>
        <div className="analysis-legend">
          <span>
            <i className={`timeline-swatch${isOverall ? " overall" : ""}`} /> One
            visit
          </span>
        </div>
      </div>

      <div className="timeline-days" role="tablist" aria-label="Choose a day">
        {data.timeline.map((item) => {
          const active = item.date === selectedDate;
          return (
            <button
              key={item.date}
              type="button"
              role="tab"
              aria-selected={active}
              className={`timeline-day${active ? " active" : ""}`}
              onClick={() => {
                setSelectedDate(item.date);
                setSelected(null);
              }}
            >
              <strong>{item.weekday}</strong>
              <span>{item.label}</span>
              <em>{item.total_minutes ? formatMinutes(item.total_minutes) : "—"}</em>
            </button>
          );
        })}
      </div>

      {!day || day.sessions.length === 0 ? (
        <div className="timeline-empty-state">
          <p>No visits recorded on {day?.label ?? "this day"}.</p>
          <span>
            {siteMode
              ? "Visits appear here once you open a site and move on."
              : "Visits appear here once an open and its close are both recorded."}
          </span>
        </div>
      ) : (
        <>
          <div className="timeline-day-summary">
            <strong>
              {day.weekday}, {day.label}
            </strong>
            <span>{formatMinutes(day.total_minutes)}</span>
            <span>
              {day.sessions.length} {day.sessions.length === 1 ? "visit" : "visits"}
            </span>
            {extraLanes > 0 && (
              <span>
                +{extraLanes} {extraLanes === 1 ? "app" : "apps"}
              </span>
            )}
          </div>

          <div className="timeline-head">
            <span className="timeline-lane-spacer" />
            <div className="timeline-axis" aria-hidden="true">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
          </div>

          <div className="timeline-lanes">
            {visibleLanes.map((lane) => (
              <div className="timeline-lane" key={lane.package}>
                <div className="timeline-lane-label">
                  <strong>{lane.app_name}</strong>
                  <span>
                    {formatVisitDuration(
                      Math.round(lane.totalSeconds / 60),
                      lane.totalSeconds,
                    )}
                  </span>
                </div>
                <div className="timeline-track">
                  <span className="timeline-grid" style={{ left: "25%" }} />
                  <span className="timeline-grid" style={{ left: "50%" }} />
                  <span className="timeline-grid" style={{ left: "75%" }} />
                  {lane.sessions.map((session, index) => {
                    const left = Math.max(
                      0,
                      Math.min(99.6, (session.start_minute / 1440) * 100),
                    );
                    const width = Math.max(
                      0.35,
                      ((session.end_minute - session.start_minute) / 1440) * 100,
                    );
                    const start = clockFromMinute(session.start_minute);
                    const end = clockFromMinute(session.end_minute);
                    const active =
                      selected &&
                      selected.package === session.package &&
                      selected.start === start &&
                      selected.end === end;
                    const durationLabel = formatVisitDuration(
                      session.minutes,
                      session.seconds,
                    );
                    return (
                      <button
                        key={`${session.start}-${index}`}
                        type="button"
                        className={`timeline-mark${isOverall ? " overall" : ""}${
                          active ? " selected" : ""
                        }`}
                        style={{
                          left: `${left}%`,
                          width: `${Math.min(100 - left, width)}%`,
                        }}
                        title={`${session.app_name} · ${start}–${end} · ${durationLabel}`}
                        aria-label={`${session.app_name}, opened ${start}, closed ${end}, ${durationLabel}`}
                        onClick={() =>
                          setSelected({
                            app_name: session.app_name,
                            package: session.package,
                            start,
                            end,
                            minutes: session.minutes,
                            seconds: session.seconds,
                          })
                        }
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="timeline-readout" aria-live="polite">
            {selected ? (
              <>
                <strong>{selected.app_name}</strong>
                <span>
                  {selected.start} → {selected.end}
                </span>
                <span>
                  {formatVisitDuration(selected.minutes, selected.seconds)}
                </span>
                <button type="button" onClick={() => setSelected(null)}>
                  Clear
                </button>
              </>
            ) : (
              <span>Tap a bar for its exact times.</span>
            )}
          </div>
        </>
      )}

      <p className="timeline-note">
        A visit is one continuous stay — opened, then closed. Tap a bar for
        its exact times. Showing the last {data.timeline_days} days; blank
        days simply had no visits.
      </p>
    </div>
  );
}

export function AnalysisBlock({
  data,
  mode = "apps",
}: {
  data: AppAnalysis;
  mode?: "apps" | "sites";
}) {
  const summary = data.summary;
  const reduceMotion = useReducedMotion();
  const isOverall = data.package === "all";
  const siteMode = mode === "sites";
  const maxDaily = Math.max(0, ...data.daily.map((point) => point.minutes));
  const tickTime = (value: number) => {
    if (maxDaily <= 60) return `${Math.round(value)}m`;
    const hours = value / 60;
    return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
  };
  const maxHours = Math.max(1, Math.ceil(maxDaily / 60));
  const hourStep = maxHours <= 3 ? 1 : 2;
  const timeDomainMax = maxDaily <= 60 ? 60 : Math.ceil(maxHours / hourStep) * hourStep * 60;
  const timeTicks =
    maxDaily <= 60
      ? [0, 30, 60]
      : Array.from(
          { length: Math.floor(timeDomainMax / 60 / hourStep) + 1 },
          (_, index) => index * hourStep * 60,
        );
  const peakHour = summary.peak_hour ?? 0;
  const peak = data.hourly[peakHour] ?? data.hourly[0];
  // "Busiest hours" plots check-ins (opens), so its callout must name the
  // most-CHECK-INS hour, not the most-MINUTES hour (summary.peak_hour) —
  // otherwise the sentence contradicts the tallest bar in the chart beside it.
  const checkInPeak = (data.hourly ?? []).reduce(
    (best, item) => (item.opens > (best?.opens ?? -1) ? item : best),
    data.hourly[0] ?? { hour: 0, minutes: 0, opens: 0 },
  );
  const busiestWeekday = [...data.weekdays].sort(
    (left, right) => right.minutes - left.minutes,
  )[0];
  const commonDuration = [...data.durations].sort(
    (left, right) => right.count - left.count,
  )[0];
  const firstOpen = data.daily.find((point) => point.first_open)?.first_open;
  const lastClose = [...data.daily]
    .reverse()
    .find((point) => point.last_close)?.last_close;
  const hasSessions = summary.session_count > 0;
  // Only list days that actually have a record. A long range used to render
  // row after row of 0m / 0 visits / dashes, which buried the real days.
  const loggedDays = data.daily
    .filter(
      (day) =>
        day.minutes > 0 ||
        day.opens > 0 ||
        day.first_open ||
        day.last_close,
    )
    .slice(-14)
    .reverse();

  return (
    <div className="analysis">
      <div className="analysis-hero">
        <div className="analysis-hero-copy">
          <span className="analysis-eyebrow">
            {siteMode
              ? isOverall
                ? "All sites together"
                : "Single site"
              : isOverall
                ? "All apps together"
                : data.category}
          </span>
          <div className="analysis-hero-number">
            <CountUp
              value={summary.active_daily_avg_minutes}
              format={formatMinutes}
            />
            <span>per active day</span>
          </div>
          <p className="analysis-hero-sub">
            {formatMinutes(summary.daily_avg_minutes)} a day across the full{" "}
            {data.days}-day range
            {siteMode
              ? ` · ${summary.apps} ${summary.apps === 1 ? "site" : "sites"}`
              : !isOverall
                ? ` · ${summary.share_of_screen_pct}% of phone time`
                : ""}
          </p>
          <div className="analysis-chips">
            {summary.change_pct === null ? (
              summary.total_minutes > 0 ? (
                <span className="analysis-chip muted">First recorded period</span>
              ) : null
            ) : summary.change_pct === 0 ? (
              <span className="analysis-chip">
                Same as the previous {data.days} {data.days === 1 ? "day" : "days"}
              </span>
            ) : (
              <span className="analysis-chip">
                {summary.change_pct > 0 ? (
                  <TrendingUp size={12} />
                ) : (
                  <TrendingDown size={12} />
                )}
                {Math.abs(summary.change_pct)}%{" "}
                {summary.change_pct > 0 ? "more" : "less"} than the previous{" "}
                {data.days} {data.days === 1 ? "day" : "days"}
              </span>
            )}
            {summary.best_day && (
              <span className="analysis-chip muted">
                Heaviest day {summary.best_day.label} ·{" "}
                {formatMinutes(summary.best_day.minutes)}
              </span>
            )}
          </div>
        </div>
        <div className="analysis-hero-spark" aria-hidden="true">
          <div className="analysis-hero-spark-head">
            <span>Daily time</span>
            <em>{data.days} {data.days === 1 ? "day" : "days"}</em>
          </div>
          <div className="analysis-hero-spark-body">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={data.daily}
                margin={{ top: 2, right: 0, left: 0, bottom: 0 }}
              >
                <Area
                  type="monotone"
                  dataKey="minutes"
                  stroke="#ddd3c5"
                  strokeWidth={1.5}
                  fill="rgba(233, 227, 217, 0.045)"
                  dot={false}
                  isAnimationActive={!reduceMotion}
                  animationDuration={600}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="analysis-hero-spark-foot">
            <span>{data.daily[0]?.label}</span>
            <span>{data.daily[data.daily.length - 1]?.label}</span>
          </div>
        </div>
      </div>

      <div className="analysis-howto">
        <span className="analysis-howto-title">What the words mean</span>
        <div className="analysis-howto-grid">
          <div>
            <strong>Minutes</strong>
            <span>
              {siteMode
                ? "Time with the tab open."
                : "Time with the app open."}
            </span>
          </div>
          <div>
            <strong>Check-ins</strong>
            <span>
              {siteMode
                ? "Every time you came back to the tab."
                : "Every time you opened the app."}
            </span>
          </div>
          <div>
            <strong>Visits</strong>
            <span>
              Individual timed stays — opened, then closed.
            </span>
          </div>
        </div>
        {firstOpen && lastClose ? (
          <p>
            In this range the first visit opened at{" "}
            <strong>{dayTime(firstOpen)}</strong> and the last one closed at{" "}
            <strong>{dayTime(lastClose)}</strong>.
          </p>
        ) : null}
      </div>

      <div className="analysis-section-label">All numbers</div>
      <div className="analysis-stats">
        <div>
          <span>Total time</span>
          <strong>
            <CountUp value={summary.total_minutes} format={formatMinutes} />
          </strong>
          <em>in {data.days} {data.days === 1 ? "day" : "days"}</em>
        </div>
        <div>
          <span>Daily average</span>
          <strong>
            <CountUp value={summary.daily_avg_minutes} suffix="m" />
          </strong>
          <em>{formatMinutes(summary.active_daily_avg_minutes)} on active days</em>
        </div>
        <div>
          <span>Check-ins</span>
          <strong>
            <CountUp value={summary.opens} />
          </strong>
          <em>
            {formatNumber(
              Math.round(summary.opens / Math.max(1, summary.active_days)),
            )}{" "}
            a day
          </em>
        </div>
        <div>
          <span>Typical visit</span>
          <strong>
            <CountUp value={summary.avg_session_minutes} suffix="m" />
          </strong>
          <em>a normal stay</em>
        </div>
        <div>
          <span>Longest visit</span>
          <strong>
            <CountUp value={summary.longest_session_minutes} suffix="m" />
          </strong>
          <em>one stay</em>
        </div>
        <div>
          <span>First opened</span>
          <strong className="sm">{summary.avg_first_open ?? "—"}</strong>
          <em>average day</em>
        </div>
        <div>
          <span>Last closed</span>
          <strong className="sm">{summary.avg_last_close ?? "—"}</strong>
          <em>average day</em>
        </div>
        <div>
          <span>Peak hour</span>
          <strong>{hasSessions && summary.peak_hour != null ? `${hourLabel(peakHour)}:00` : "—"}</strong>
          <em>{hasSessions && summary.peak_hour != null ? `${formatNumber(peak?.opens ?? 0)} ${(peak?.opens ?? 0) === 1 ? "check-in" : "check-ins"}` : "no visits"}</em>
        </div>
        <div>
          <span>Visits</span>
          <strong>
            <CountUp value={summary.session_count} />
          </strong>
          <em>{formatNumber(summary.sessions_per_day)} a day</em>
        </div>
        <div>
          <span>Active days</span>
          <strong>
            {summary.active_days}
            <em className="inline"> / {data.days}</em>
          </strong>
          <em>with any use</em>
        </div>
        {siteMode ? (
          <>
            <div>
              <span>Sites</span>
              <strong>{summary.apps}</strong>
              <em>in this range</em>
            </div>
            <div>
              <span>Heaviest day</span>
              <strong className="sm">{summary.best_day?.label ?? "—"}</strong>
              <em>
                {summary.best_day
                  ? formatMinutes(summary.best_day.minutes)
                  : "no visits"}
              </em>
            </div>
          </>
        ) : (
          <>
            <div>
              <span>Reels</span>
              <strong>
                <CountUp value={summary.reels} />
              </strong>
              <em>short-video scrolls</em>
            </div>
            <div>
              <span>Taps</span>
              <strong>
                <CountUp value={summary.touches} />
              </strong>
              <em>touch interactions</em>
            </div>
          </>
        )}
      </div>

      {data.patterns && (
        <div className="analysis-pattern">
          <div className="analysis-section-label">Rhythm</div>
          <PatternPanel
            patterns={data.patterns}
            flush
            title={
              siteMode
                ? isOverall
                  ? "When you browse"
                  : "When you visit"
                : isOverall
                  ? "Your weekly rhythm"
                  : "When you open it"
            }
            subtitle="Average minutes by weekday and hour, with the habits around them"
          />
        </div>
      )}

      <SessionTimeline
        key={`${data.days}-${data.start}-${data.package}-${data.app_name}`}
        data={data}
        siteMode={siteMode}
      />

      <div className="analysis-daily-log">
        <div className="analysis-section-label">Daily log</div>
        <div className="table-wrap">
          <table className="usage-table">
            <thead>
              <tr>
                <th>Day</th>
                <th>Time</th>
                <th>{siteMode ? "Visits" : "Opens"}</th>
                <th>First open</th>
                <th>Last close</th>
              </tr>
            </thead>
            <tbody>
              {loggedDays.length === 0 ? (
                <tr>
                  <td colSpan={5} className="analysis-daily-empty">
                    No days with recorded activity in this range.
                  </td>
                </tr>
              ) : (
                loggedDays.map((day) => (
                  <tr key={day.date}>
                    <td data-label="Day">{day.label}</td>
                    <td data-label="Time">{formatMinutes(day.minutes)}</td>
                    <td data-label={siteMode ? "Visits" : "Opens"}>
                      {formatNumber(day.opens)}
                    </td>
                    <td data-label="First open">
                      {day.first_open ? clock(day.first_open) : "—"}
                    </td>
                    <td data-label="Last close">
                      {day.last_close ? clock(day.last_close) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="analysis-daily-log-note">
          {loggedDays.length === 0
            ? "Nothing has been recorded in this range yet."
            : `Showing the last ${loggedDays.length} ${
                loggedDays.length === 1 ? "day" : "days"
              } with recorded activity.`}
        </p>
      </div>

      <AnalysisChart
        title="Usage over time"
        subtitle={`Minutes and check-ins · last ${data.days} ${data.days === 1 ? "day" : "days"}`}
        className="wide"
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data.daily}
            margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          >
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
              domain={[0, timeDomainMax]}
              ticks={timeTicks}
              tickFormatter={tickTime}
            />
            <YAxis yAxisId="right" orientation="right" hide />
            <Tooltip content={<Tip dayChart />} />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="minutes"
              name="Minutes"
                stroke="#e9e3d9"
                strokeWidth={2}
                fill="rgba(233, 227, 217, 0.05)"
                dot={false}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="opens"
              name="Check-ins"
              stroke="#938a7d"
              strokeWidth={1.4}
              strokeDasharray="4 4"
              dot={false}
              isAnimationActive={!reduceMotion}
              animationDuration={600}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </AnalysisChart>
      <p className="analysis-chart-note analysis-note-wide">
        Area = minutes, dashed line = check-ins. Flat days had neither.
      </p>

      <div className="analysis-grid">
        <AnalysisChart
          title="Busiest hours"
          subtitle="When you come back most"
          note={
            hasSessions ? (
              <>
                Most check-ins happen around{" "}
                <strong>{hourLabel(checkInPeak.hour)}:00</strong> —{" "}
                {formatNumber(checkInPeak.opens)} in this range.
              </>
            ) : null
          }
        >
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
                name="Check-ins"
                fill="#938a7d"
                radius={[3, 3, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart
          title="Time of day"
          subtitle="Where the minutes go"
          note={
            hasSessions ? (
              <>
                Your heaviest hour is{" "}
                <strong>{hourLabel(peakHour)}:00</strong> —{" "}
                {formatMinutes(peak?.minutes ?? 0)} across the range.
              </>
            ) : null
          }
        >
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
                name="Minutes"
                fill="#efe8dc"
                radius={[3, 3, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="analysis-grid">
        <AnalysisChart
          title="By weekday"
          subtitle="Which days take the most"
          note={
            busiestWeekday && busiestWeekday.minutes > 0 ? (
              <>
                <strong>{busiestWeekday.day}</strong> is the busiest day with{" "}
                {formatMinutes(busiestWeekday.minutes)}.
              </>
            ) : null
          }
        >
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
                name="Minutes"
                fill="#b7ad9e"
                radius={[4, 4, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>

        <AnalysisChart
          title="Visit lengths"
          subtitle="Quick check or long stay?"
          note={
            commonDuration && commonDuration.count > 0 ? (
              <>
                Most visits last <strong>{commonDuration.label}</strong> —{" "}
                {formatNumber(commonDuration.count)} visits.
              </>
            ) : null
          }
        >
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
                name="Visits"
                fill="#7a7266"
                radius={[4, 4, 1, 1]}
                isAnimationActive={!reduceMotion}
                animationDuration={600}
              />
            </BarChart>
          </ResponsiveContainer>
        </AnalysisChart>
      </div>

      <div className="sessions-block">
        <div className="analysis-chart-head">
          <div>
            <h3>Recent visits</h3>
            <p>
              Newest first ·{" "}
              {siteMode ? "any site · " : isOverall ? "any app · " : ""}last 12
            </p>
          </div>
        </div>
        <ul className="session-list">
          {data.sessions.map((session, index) => (
            <li key={`${session.start}-${index}`}>
              {isOverall && (
                <span className="session-app">{session.app_name ?? "App"}</span>
              )}
              <span className="session-date">
                {new Date(session.start).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}
              </span>
              <span className="session-time">
                {clock(session.start)} → {clock(session.end)}
              </span>
              <span className="session-duration">
                {formatVisitDuration(session.minutes, session.seconds)}
              </span>
            </li>
          ))}
        </ul>
        {data.sessions.length === 0 && (
          <p className="empty-note">Nothing here yet — visits show up after you use it.</p>
        )}
      </div>
    </div>
  );
}
