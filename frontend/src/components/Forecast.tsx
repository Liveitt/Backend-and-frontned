import type { ReactNode } from "react";

export interface ForecastApp {
  name: string;
  detail: string;
  predictedMinutes: number;
}

/**
 * Average of the last few completed tracked days — an honest, explainable
 * projection. Today is always excluded: its minutes are still accumulating,
 * so including them pulled "tomorrow" toward a partial day.
 */
export function trailingAverage<T extends { date: string }>(
  daily: T[],
  minutesOf: (day: T) => number,
  today: string,
  lookback = 7,
): { basis: number; predicted: number } {
  const tracked = daily
    .filter((day) => day.date !== today)
    .map(minutesOf)
    .filter((value) => value > 0)
    .slice(-30);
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
          {rows.map((row) => {
            const empty = row.predictedMinutes <= 0;
            return (
              <li key={row.name} className={empty ? "is-empty" : undefined}>
                <div className="frow-top">
                  <span className="fname" title={row.name}>
                    {row.name}
                  </span>
                  <span className="fdetail">{row.detail}</span>
                  <span className="fvalue">≈{row.predictedMinutes}m</span>
                </div>
                <span
                  className="fbar"
                  role="img"
                  aria-label={`${row.predictedMinutes} minutes predicted`}
                >
                  <i
                    style={{
                      transform: `scaleX(${
                        empty
                          ? 0
                          : Math.max(0.04, row.predictedMinutes / max)
                      })`,
                    }}
                  />
                </span>
              </li>
            );
          })}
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
