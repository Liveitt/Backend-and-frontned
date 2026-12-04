import { useState, type FocusEvent, type MouseEvent } from "react";
import type { HeatCell, Heatmap as HeatmapData } from "../types";
import { formatMinutes, formatNumber, pad, parseDay, shortDate } from "../utils";

const GREENS = [
  "#282420",
  "#12301e",
  "#14462a",
  "#1a6338",
  "#239246",
  "#31bb57",
  "#4be07a",
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface Tip {
  x: number;
  y: number;
  cell: HeatCell;
}

function swatch(level: number): string {
  return GREENS[Math.min(Math.max(level, 0), GREENS.length - 1)];
}

function mondayIndex(day: Date): number {
  return (day.getDay() + 6) % 7;
}

function tooltipTitle(cell: HeatCell): string {
  const date = parseDay(cell.date).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return cell.hour !== undefined ? `${date} · ${pad(cell.hour)}:00` : date;
}

function cellLabel(cell: HeatCell, noun: string, clickable: boolean): string {
  const parts = [`${formatMinutes(cell.value)} ${noun}`];
  if (cell.phone !== undefined) {
    parts.push(`${formatMinutes(cell.phone)} on phone`);
  }
  if (cell.reels) {
    parts.push(`${formatNumber(cell.reels)} reels`);
  }
  const suffix = clickable ? ". Open the full day." : ".";
  return `${tooltipTitle(cell)}: ${parts.join(", ")}${suffix}`;
}

export function Heatmap({
  data,
  onSelectDay,
  noun = "focus",
  remainder = "other screen",
}: {
  data: HeatmapData;
  onSelectDay?: (date: string) => void;
  noun?: string;
  remainder?: string;
}) {
  const [tip, setTip] = useState<Tip | null>(null);
  const todayIso = new Date().toLocaleDateString("en-CA");

  const showTip = (
    event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>,
    cell: HeatCell,
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({
      x: Math.min(
        Math.max(rect.left + rect.width / 2, 120),
        window.innerWidth - 120,
      ),
      y: rect.top,
      cell,
    });
  };

  const open = (cell: HeatCell) => {
    if (cell.future) return;
    onSelectDay?.(cell.date);
  };

  const active = [...data.days, ...data.hours].filter(
    (cell) => cell.value > 0 && !cell.future,
  );

  const renderStrip = (mode: "four" | "year") => {
    const sorted = [...data.days].sort((a, b) => a.date.localeCompare(b.date));
    if (!sorted.length) return null;
    const leading = mondayIndex(parseDay(sorted[0].date));
    const flat: (HeatCell | null)[] = [
      ...Array.from({ length: leading }, () => null),
      ...sorted,
    ];
    while (flat.length % 7 !== 0) flat.push(null);
    const weekCount = Math.max(1, flat.length / 7);
    const weeks: (HeatCell | null)[][] = Array.from(
      { length: weekCount },
      (_, w) => flat.slice(w * 7, w * 7 + 7),
    );

    const labels: string[] = Array.from({ length: weekCount }, () => "");
    weeks.forEach((week, w) => {
      for (const cell of week) {
        if (!cell) continue;
        const d = parseDay(cell.date);
        if (d.getDate() <= 7) {
          const label = d.toLocaleDateString("en-US", { month: "short" });
          const prev = labels.slice(0, w).reverse().find(Boolean);
          if (prev !== label) labels[w] = label;
          break;
        }
      }
    });
    if (!labels[0]) {
      labels[0] = parseDay(sorted[0].date).toLocaleDateString("en-US", {
        month: "short",
      });
    }

    return (
      <div className={`four-wrap strip-${mode}`}>
        <div className="four-inner">
          <div className="four-month-row" aria-hidden="true">
            {labels.map((label, i) => (
              <span key={i} className="four-month">
                {label}
              </span>
            ))}
          </div>
          <div className="four-body">
            <div className="four-side" aria-hidden="true">
              <span>Mon</span>
              <span />
              <span>Wed</span>
              <span />
              <span>Fri</span>
              <span />
              <span />
            </div>
            {weeks.map((week, wi) => (
              <div
                className="four-week"
                key={wi}
                style={{ animationDelay: `${Math.min(wi * 35, 600)}ms` }}
              >
                {week.map((cell, di) => {
                  if (!cell) {
                    return <span key={di} className="four-cell blank" />;
                  }
                  const order = wi * 7 + di;
                  const lit = cell.value > 0 && !cell.future;
                  return (
                    <button
                      type="button"
                      key={cell.date}
                      className={`four-cell${cell.future ? " future" : ""}${
                        cell.date === todayIso ? " today" : ""
                      }${lit ? " lit" : ""}`}
                      style={{
                        background: cell.future ? undefined : swatch(cell.level),
                        animationDelay: `${Math.min(order * 7, 900)}ms`,
                        ["--glow" as string]: lit
                          ? `0 0 ${6 + cell.level * 3}px rgba(49, 187, 87, ${0.12 + cell.level * 0.06})`
                          : undefined,
                      }}
                      onClick={() => open(cell)}
                      onMouseEnter={(event) => showTip(event, cell)}
                      onMouseLeave={() => setTip(null)}
                      onFocus={(event) => showTip(event, cell)}
                      onBlur={() => setTip(null)}
                      aria-label={cellLabel(cell, noun, !!onSelectDay)}
                      aria-disabled={cell.future}
                      tabIndex={cell.future ? -1 : 0}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderFour = () => renderStrip("four");

  const renderYear = () => {
    const year = parseDay(data.start).getFullYear();
    const months = Array.from({ length: 12 }, (_, month) => {
      const cells = data.days
        .filter((cell) => {
          const d = parseDay(cell.date);
          return d.getFullYear() === year && d.getMonth() === month;
        })
        .sort((a, b) => a.date.localeCompare(b.date));
      const total = cells.reduce((sum, cell) => sum + cell.value, 0);
      const leading = cells.length ? mondayIndex(parseDay(cells[0].date)) : 0;
      const flat: (HeatCell | null)[] = [
        ...Array.from({ length: leading }, () => null),
        ...cells,
      ];
      while (flat.length % 7 !== 0) flat.push(null);
      const weeks: (HeatCell | null)[][] = [];
      for (let i = 0; i < flat.length; i += 7) {
        weeks.push(flat.slice(i, i + 7));
      }
      return {
        label: new Date(year, month, 1).toLocaleDateString("en-US", {
          month: "short",
        }),
        cells,
        weeks,
        total,
      };
    });

    return (
      <div className="year-grid">
        {months.map((month, monthIndex) => (
          <div
            className={`year-month${month.total === 0 ? " is-empty" : ""}`}
            key={month.label + monthIndex}
            style={{ animationDelay: `${Math.min(monthIndex * 30, 360)}ms` }}
          >
            <div className="year-month-head">
              <span>{month.label}</span>
              <em>
                {month.total === 0 ? "—" : formatMinutes(month.total)}
              </em>
            </div>
            <div className="year-month-body">
              {month.weeks.map((week, wi) => (
                <div className="four-week" key={wi}>
                  {week.map((cell, di) => {
                    if (!cell) {
                      return <span key={di} className="four-cell blank" />;
                    }
                    const lit = cell.value > 0 && !cell.future;
                    return (
                      <button
                        type="button"
                        key={cell.date}
                        className={`four-cell${cell.future ? " future" : ""}${
                          cell.date === todayIso ? " today" : ""
                        }${lit ? " lit" : ""}`}
                        style={{
                          background: cell.future
                            ? undefined
                            : swatch(cell.level),
                          animationDelay: `${Math.min((monthIndex * 42 + wi * 7 + di) * 3, 700)}ms`,
                          ["--glow" as string]: lit
                            ? `0 0 ${6 + cell.level * 3}px rgba(49, 187, 87, ${0.12 + cell.level * 0.06})`
                            : undefined,
                        }}
                        onClick={() => open(cell)}
                        onMouseEnter={(event) => showTip(event, cell)}
                        onMouseLeave={() => setTip(null)}
                        onFocus={(event) => showTip(event, cell)}
                        onBlur={() => setTip(null)}
                        aria-label={cellLabel(cell, noun, !!onSelectDay)}
                        aria-disabled={cell.future}
                        tabIndex={cell.future ? -1 : 0}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderMonth = () => {
    const cells = data.days;
    const leading = cells.length ? mondayIndex(parseDay(cells[0].date)) : 0;
    const trailing = (7 - ((leading + cells.length) % 7)) % 7;

    return (
      <div className="month-calendar-wrap">
        <div className="month-calendar-head" aria-hidden="true">
          {WEEKDAYS.map((day) => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="month-calendar">
          {Array.from({ length: leading }).map((_, index) => (
            <span className="month-day blank" key={`lead-${index}`} />
          ))}
          {cells.map((cell, index) => {
            const d = parseDay(cell.date);
            const lit = cell.value > 0 && !cell.future;
            return (
              <button
                type="button"
                key={cell.date}
                className={`month-day${cell.future ? " future" : ""}${
                  cell.date === todayIso ? " today" : ""
                }${lit ? " lit" : ""}`}
                style={{
                  background: cell.future ? undefined : swatch(cell.level),
                  color: cell.level >= 4 ? "#04130a" : "#e9e3d9",
                  animationDelay: `${Math.min(index * 6, 400)}ms`,
                  ["--glow" as string]: lit
                    ? `0 0 ${8 + cell.level * 4}px rgba(49, 187, 87, ${0.14 + cell.level * 0.05})`
                    : undefined,
                }}
                onClick={() => open(cell)}
                onMouseEnter={(event) => showTip(event, cell)}
                onMouseLeave={() => setTip(null)}
                onFocus={(event) => showTip(event, cell)}
                onBlur={() => setTip(null)}
                aria-label={cellLabel(cell, noun, !!onSelectDay)}
                aria-disabled={cell.future}
                tabIndex={cell.future ? -1 : 0}
              >
                <span className="md-date">{d.getDate()}</span>
                <span className="md-value">
                  {cell.value ? formatMinutes(cell.value) : ""}
                </span>
              </button>
            );
          })}
          {Array.from({ length: trailing }).map((_, index) => (
            <span className="month-day blank" key={`trail-${index}`} />
          ))}
        </div>
      </div>
    );
  };

  const renderWeek = () => {
    const days = data.days;
    const byKey = new Map(
      data.hours.map((cell) => [`${cell.date}-${cell.hour}`, cell]),
    );

    return (
      <div className="week-heat">
        <div className="week-heat-head">
          <span aria-hidden="true" />
          {days.map((day) => (
            <span
              key={day.date}
              className={day.date === todayIso ? "today" : ""}
            >
              {parseDay(day.date).toLocaleDateString("en-US", { weekday: "short" })}{" "}
              {parseDay(day.date).getDate()}
            </span>
          ))}
        </div>
        {Array.from({ length: 24 }, (_, hour) => (
          <div
            className="week-heat-row"
            key={hour}
            style={{ animationDelay: `${hour * 10}ms` }}
          >
            <span className="week-hour" aria-hidden="true">
              {hour % 3 === 0 ? pad(hour) : ""}
            </span>
            {days.map((day) => {
              const cell = byKey.get(`${day.date}-${hour}`);
              if (!cell) {
                return (
                  <span
                    className="week-cell"
                    key={`${day.date}-${hour}`}
                    aria-hidden="true"
                  />
                );
              }
              return (
                <button
                  type="button"
                  key={`${day.date}-${hour}`}
                  className={`week-cell${cell.future ? " future" : ""}`}
                  style={{
                    background: !cell.future ? swatch(cell.level) : undefined,
                  }}
                  onClick={() => open(cell)}
                  onMouseEnter={(event) => showTip(event, cell)}
                  onMouseLeave={() => setTip(null)}
                  aria-label={cellLabel(cell, noun, !!onSelectDay)}
                  aria-disabled={cell.future}
                  tabIndex={cell.future ? -1 : 0}
                />
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      className="heatmap-v2"
      role="group"
      aria-label={`${noun[0].toUpperCase() + noun.slice(1)} heatmap for ${data.label}. ${formatMinutes(
        data.total_minutes,
      )} logged. Darker green means more ${noun}.${onSelectDay ? " Click a day for its full report." : ""}`}
    >
      {data.mode === "year" && renderYear()}
      {data.mode === "four" && renderFour()}
      {data.mode === "month" && renderMonth()}
      {data.mode === "week" && renderWeek()}

      {tip && (
        <div className="hm-tooltip" style={{ left: tip.x, top: tip.y }}>
          <strong>{tooltipTitle(tip.cell)}</strong>
          <span>
            <i className="dot-green" /> {formatMinutes(tip.cell.value)} {noun}
          </span>
          {tip.cell.phone !== undefined && (
            <span>
              <i className="dot-grey" /> {formatMinutes(tip.cell.phone)} phone
            </span>
          )}
          {tip.cell.hour === undefined && remainder && (
            <span>
              <i className="dot-grey" /> {formatMinutes(tip.cell.screen)}{" "}
              {remainder}
            </span>
          )}
          {!!tip.cell.reels && (
            <span>
              <i className="dot-grey" /> {formatNumber(tip.cell.reels)} reels
            </span>
          )}
          {!!tip.cell.opens && (
            <span>
              <i className="dot-grey" /> {formatNumber(tip.cell.opens)} opens
            </span>
          )}
          {!tip.cell.future && onSelectDay && <em>Click for the full day</em>}
        </div>
      )}

      <table className="sr-only">
        <caption>
          {noun} minutes for {data.label}, {data.start} to {data.end}
        </caption>
        <tbody>
          {active.map((cell) => (
            <tr key={`${cell.date}-${cell.hour ?? "day"}`}>
              <th scope="row">
                {cell.hour !== undefined
                  ? `${shortDate(cell.date)} at ${pad(cell.hour)}:00`
                  : shortDate(cell.date)}
              </th>
              <td>{formatMinutes(cell.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
