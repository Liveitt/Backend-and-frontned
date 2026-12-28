import type { PatternMetrics } from "../types";
import { formatMinutes } from "../utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function levelFor(value: number, max: number): number {
  if (value <= 0) return 0;
  return Math.max(1, Math.min(5, Math.ceil((value / Math.max(1, max)) * 5)));
}

export function PatternPanel({
  patterns,
  title = "Your rhythm",
  subtitle = "Typical minutes by weekday and hour",
  compact = false,
  flush = false,
}: {
  patterns: PatternMetrics;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  flush?: boolean;
}) {
  const max = Math.max(1, ...patterns.weekday_hours.flat());
  const dayOrder = Array.from(
    { length: 7 },
    (_, index) => (index + (patterns.week_start ?? 0)) % 7,
  );
  const peak = patterns.peak_hours.map((item) => hourLabel(item.hour));
  const quiet = patterns.quiet_hours.map((item) => hourLabel(item.hour));
  const metrics = [
    {
      label: "Weekday / weekend",
      value: `${formatMinutes(patterns.weekday_avg_minutes)} / ${formatMinutes(
        patterns.weekend_avg_minutes,
      )}`,
      detail: "average active day",
    },
    {
      label: "Consistency",
      value: `${patterns.consistency_pct}%`,
      detail: "day-to-day steadiness",
    },
    {
      label: "Peak hours",
      value: peak.length ? peak.join(" · ") : "—",
      detail: "busiest clock hours",
    },
    {
      label: "Quiet hours",
      value: quiet.length ? quiet.join(" · ") : "—",
      detail: "lowest waking hours",
    },
    {
      label: "Active streak",
      value: `${patterns.active_streak}d`,
      detail: `best ${patterns.longest_streak} ${
        patterns.longest_streak === 1 ? "day" : "days"
      }`,
    },
    {
      label: "Visit gap",
      value: patterns.avg_gap_minutes
        ? formatMinutes(patterns.avg_gap_minutes)
        : "—",
      detail:
        patterns.longest_gap_minutes > 0
          ? `longest ${formatMinutes(patterns.longest_gap_minutes)}`
          : "between sessions",
    },
  ];

  if (patterns.late_night_nights > 0) {
    metrics.push({
      label: "Late window",
      value: formatMinutes(patterns.late_night_minutes),
      detail: `${patterns.late_night_nights} night${
        patterns.late_night_nights === 1 ? "" : "s"
      }`,
    });
  }
  if (patterns.budget_minutes > 0) {
    metrics.push({
      label: "Under budget",
      value: `${patterns.under_budget_days} / ${patterns.active_days}`,
      detail: `${formatMinutes(patterns.budget_minutes)} daily`,
    });
  }
  if (patterns.focus_goal_minutes > 0) {
    metrics.push({
      label: "Focus goal",
      value: `${patterns.focus_goal_days} ${
        patterns.focus_goal_days === 1 ? "day" : "days"
      }`,
      detail: `${formatMinutes(patterns.focus_goal_minutes)} target`,
    });
  }

  return (
    <div className={`pattern-panel${flush ? " flush" : ""}`}>
      <div className="pattern-head">
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
        <span className="pattern-legend">
          <i className="pattern-legend-swatch" /> low
          <i className="pattern-legend-swatch strong" /> high
        </span>
      </div>

      <div className="pattern-grid-wrap">
        <div
          className="pattern-grid"
          role="img"
          aria-label="Average usage by weekday and hour"
        >
          <div className="pattern-row pattern-header" aria-hidden="true">
            <span className="pattern-day" />
            {Array.from({ length: 24 }, (_, hour) => (
              <span className="pattern-hour" key={`h-${hour}`}>
                {hour % 3 === 0 ? String(hour).padStart(2, "0") : ""}
              </span>
            ))}
          </div>
          {dayOrder.map((weekday) => {
            const day = WEEKDAYS[weekday];
            return (
              <div className="pattern-row" key={day}>
                <span className="pattern-day">{day}</span>
                {patterns.weekday_hours[weekday].map((value, hour) => (
                  <span
                    key={`${day}-${hour}`}
                    className={`pattern-cell level-${levelFor(value, max)}`}
                    title={`${day} ${hourLabel(hour)} · ${formatMinutes(value)} average`}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className={`pattern-metrics${compact ? " compact" : ""}`}>
        {metrics.map((metric) => (
          <div key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            <em>{metric.detail}</em>
          </div>
        ))}
      </div>

      {!compact && (
        <p className="pattern-note">
          Each cell is the average for that weekday and hour across{" "}
          {patterns.period_days}{" "}
          {patterns.period_days === 1 ? "day" : "days"}.{" "}
          {patterns.best_day
            ? `Heaviest day ${patterns.best_day.label} · ${formatMinutes(
                patterns.best_day.minutes,
              )}.`
            : ""}
          {patterns.days_since_last !== null
            ? patterns.days_since_last === 0
              ? " Last used today."
              : ` Last used ${patterns.days_since_last} day${
                  patterns.days_since_last === 1 ? "" : "s"
                } ago.`
            : ""}
        </p>
      )}
    </div>
  );
}
