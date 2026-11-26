import { useState, type MouseEvent } from "react";
import { motion } from "framer-motion";
import type { HeatCell, Heatmap as HeatmapData } from "../types";
import { formatMinutes, pad, parseDay, shortDate } from "../utils";

const GREENS = [
  "rgba(255,255,255,0.05)",
  "#0a2313",
  "#0e351a",
  "#135024",
  "#1a7333",
  "#22a144",
  "#30d158",
];

interface Tip {
  x: number;
  y: number;
  cell: HeatCell;
}

export function Heatmap({ data }: { data: HeatmapData }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const isYear = data.mode === "year";
  const cell = isYear ? 16 : 20;
  const columns = data.col_labels.length;
  const template = `36px repeat(${columns}, ${cell}px)`;

  const active = data.rows
    .flatMap((row) => row.cells)
    .filter((item): item is HeatCell => Boolean(item) && item!.value > 0);

  const showTip = (event: MouseEvent<HTMLDivElement>, hovered: HeatCell) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({
      x: Math.min(Math.max(rect.left + rect.width / 2, 120), window.innerWidth - 120),
      y: rect.top,
      cell: hovered,
    });
  };

  const tooltipDate = (hovered: HeatCell) => {
    if (hovered.hour !== undefined) {
      return `${shortDate(hovered.date)} · ${pad(hovered.hour)}:00`;
    }
    return parseDay(hovered.date).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  };

  return (
    <div className="heatmap-wrap">
      <div className="heatmap-scroll">
        <div
          className="hm-axis hm-axis-top"
          style={{ gridTemplateColumns: template }}
          aria-hidden="true"
        >
          <div />
          {data.col_labels.map((label, index) => (
            <span key={index} className={label ? "" : "hm-axis-hide"}>
              {label}
            </span>
          ))}
        </div>

        <div
          className="heatmap"
          role="img"
          aria-label={`Focus heatmap for ${
            isYear ? "this year" : "the last seven days"
          }. ${formatMinutes(
            data.total_minutes,
          )} of deep work logged. Darker green means more focus.`}
        >
          {data.rows.map((row, rowIndex) => (
            <motion.div
              key={`${row.label}-${rowIndex}`}
              className="hm-row"
              style={{ gridTemplateColumns: template }}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                delay: Math.min(rowIndex * 0.03, 0.24),
                duration: 0.4,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <div className="hm-label">{row.label}</div>
              {row.cells.map((hovered, index) =>
                hovered ? (
                  <div
                    key={`${hovered.date}-${hovered.hour ?? "d"}`}
                    className={`hm-cell${hovered.future ? " future" : ""}`}
                    style={{
                      width: cell,
                      height: cell,
                      background: hovered.future
                        ? undefined
                        : GREENS[Math.min(hovered.level, GREENS.length - 1)],
                    }}
                    onMouseEnter={(event) => showTip(event, hovered)}
                    onMouseLeave={() => setTip(null)}
                  />
                ) : (
                  <div
                    key={`empty-${rowIndex}-${index}`}
                    className="hm-cell empty"
                  />
                ),
              )}
            </motion.div>
          ))}
        </div>
      </div>

      {tip && (
        <div className="hm-tooltip" style={{ left: tip.x, top: tip.y }}>
          <strong>{tooltipDate(tip.cell)}</strong>
          <span>
            <i className="dot-green" /> {formatMinutes(tip.cell.value)} focus
          </span>
          <span>
            <i className="dot-grey" /> {formatMinutes(tip.cell.screen)} screen
          </span>
        </div>
      )}

      <table className="sr-only">
        <caption>
          Focus minutes per {isYear ? "day" : "hour"}, {data.start} to {data.end}
        </caption>
        <tbody>
          {active.map((item) => (
            <tr key={`${item.date}-${item.hour ?? "day"}`}>
              <th scope="row">
                {item.hour !== undefined
                  ? `${shortDate(item.date)} at ${pad(item.hour)}:00`
                  : shortDate(item.date)}
              </th>
              <td>{formatMinutes(item.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
