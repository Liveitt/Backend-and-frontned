import type { ReactNode } from "react";

export interface WheelHour {
  hour: number;
  minutes: number;
  focus?: number;
}

/** A 24-hour clock: each hour is a bar around the dial. Longer = more minutes. */
export function DayWheel({ hours }: { hours: WheelHour[] }) {
  const size = 240;
  const center = size / 2;
  const inner = 66;
  const outer = 102;
  const max = Math.max(1, ...hours.map((item) => item.minutes));
  const peak =
    hours.reduce(
      (best, item) => (item.minutes > best.minutes ? item : best),
      hours[0] ?? { hour: 0, minutes: 0 },
    ).hour ?? 0;
  const total = hours.reduce((sum, item) => sum + item.minutes, 0);

  const point = (hour: number, radius: number) => {
    const angle = (hour / 24) * Math.PI * 2 - Math.PI / 2;
    return {
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    };
  };

  return (
    <div className="wheel-wrap">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="wheel-svg"
        role="img"
        aria-label={`24-hour wheel. Busiest hour ${String(peak).padStart(2, "0")}:00.`}
      >
        <circle
          cx={center}
          cy={center}
          r={outer + 6}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={1}
        />
        {hours.map((item) => {
          const ratio = item.minutes / max;
          if (ratio <= 0) return null;
          const from = point(item.hour + 0.5, inner);
          const to = point(item.hour + 0.5, inner + (outer - inner) * ratio);
          const focusShare =
            item.focus != null && item.minutes > 0
              ? item.focus / item.minutes
              : 0;
          const hourLabel = `${String(item.hour).padStart(2, "0")}:00`;
          return (
            <line
              key={item.hour}
              className="wheel-bar"
              style={{ animationDelay: `${Math.min(item.hour * 30, 690)}ms` }}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={focusShare >= 0.5 ? "#30d158" : "#fafafa"}
              strokeOpacity={0.25 + 0.75 * ratio}
              strokeWidth={11}
              strokeLinecap="butt"
            >
              <title>
                {hourLabel} · {item.minutes} min
                {item.focus != null ? ` · ${item.focus} focus` : ""}
              </title>
            </line>
          );
        })}
        {[0, 6, 12, 18].map((hour) => {
          const at = point(hour, outer + 16);
          return (
            <text
              key={hour}
              x={at.x}
              y={at.y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="wheel-tick"
            >
              {String(hour).padStart(2, "0")}
            </text>
          );
        })}
        <text
          x={center}
          y={center - 8}
          textAnchor="middle"
          className="wheel-total"
        >
          {total >= 60
            ? `${Math.floor(total / 60)}h${total % 60 ? ` ${total % 60}m` : ""}`
            : `${total}m`}
        </text>
        <text
          x={center}
          y={center + 14}
          textAnchor="middle"
          className="wheel-peak"
        >
          peak {String(peak).padStart(2, "0")}:00
        </text>
      </svg>
      <p className="wheel-note">
        Every bar is one hour, starting at midnight at the top. Longer bars
        mean more minutes; green bars were mostly focus.
      </p>
    </div>
  );
}

export interface ForecastApp {
  name: string;
  detail: string;
  predictedMinutes: number;
}

/** Average of the last few tracked days — an honest, explainable projection. */
export function trailingAverage(
  dailyMinutes: number[],
  lookback = 7,
): { basis: number; predicted: number } {
  const tracked = dailyMinutes.filter((value) => value > 0).slice(-30);
  const window = tracked.slice(-lookback);
  if (window.length === 0) return { basis: 0, predicted: 0 };
  const sum = window.reduce((total, value) => total + value, 0);
  return { basis: window.length, predicted: Math.round(sum / window.length) };
}

export function ForecastCard({
  title,
  total,
  totalSub,
  rows,
  chips,
  note,
}: {
  title: string;
  total: ReactNode;
  totalSub: string;
  rows: ForecastApp[];
  chips?: string[];
  note: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.predictedMinutes));
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">{title}</h2>
          <p className="card-sub">
            A projection from your recent days — not a promise.
          </p>
        </div>
        <span className="badge badge-dashed">forecast</span>
      </div>
      <div className="forecast-total">
        <strong>{total}</strong>
        <span>{totalSub}</span>
      </div>
      {rows.length > 0 && (
        <ul className="forecast-rows">
          {rows.map((row) => (
            <li key={row.name}>
              <span className="fname">{row.name}</span>
              <span
                className="fbar"
                role="img"
                aria-label={`${row.predictedMinutes} minutes predicted`}
              >
                <i
                  style={{
                    width: `${Math.max(4, (row.predictedMinutes / max) * 100)}%`,
                  }}
                />
              </span>
              <span className="fdetail">{row.detail}</span>
              <span className="fvalue">≈{row.predictedMinutes}m</span>
            </li>
          ))}
        </ul>
      )}
      {chips && chips.length > 0 && (
        <div className="forecast-chips">
          {chips.map((chip) => (
            <span key={chip} className="forecast-chip">
              {chip}
            </span>
          ))}
        </div>
      )}
      <p className="forecast-note">{note}</p>
    </section>
  );
}
