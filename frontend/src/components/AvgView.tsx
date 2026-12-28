import { formatMinutes } from "../utils";

export interface AvgStat {
  value: string;
  label: string;
  fraction: number;
  accent?: boolean;
}

export interface AvgShareItem {
  name: string;
  value: number;
  share: number;
  detail?: string;
}

const RING_TRACK = "rgba(233,227,217,0.12)";
const RING_FILL = "#e9e3d9";
const RING_ACCENT = "#f5efe5";

export function StatRing({
  value,
  label,
  fraction,
  accent = false,
}: AvgStat) {
  const r = 15.5;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, fraction));
  return (
    <div className="stat-ring-card">
      <svg viewBox="0 0 36 36" className="stat-ring" aria-hidden="true">
        <circle
          cx="18"
          cy="18"
          r={r}
          fill="none"
          stroke={RING_TRACK}
          strokeWidth="3.5"
        />
        {clamped > 0 && (
          <circle
            cx="18"
            cy="18"
            r={r}
            fill="none"
            stroke={accent ? RING_ACCENT : RING_FILL}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeDasharray={`${Math.max(0.02, clamped * c)} ${c}`}
            transform="rotate(-90 18 18)"
          />
        )}
      </svg>
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}

const MONO = [
  "#e9e3d9",
  "#ccc2b3",
  "#9a9184",
  "#7a7266",
  "#555046",
  "#3d3730",
  "#28241f",
  "#1a1815",
];

export function ShareDonut({
  items,
  total,
  centerLabel,
}: {
  items: AvgShareItem[];
  total: string;
  centerLabel: string;
}) {
  const r = 54;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="share-donut-wrap">
      <svg
        viewBox="0 0 140 140"
        className="share-donut"
        role="img"
        aria-label={`${centerLabel}: ${total}`}
      >
        {items.map((item, index) => {
          const length = Math.max(0, (item.share / 100) * c);
          const dash = Math.min(c, Math.max(0.5, length - 2));
          const el = (
            <circle
              key={`${item.name}-${index}`}
              cx="70"
              cy="70"
              r={r}
              fill="none"
              stroke={MONO[index % MONO.length]}
              strokeWidth={17}
              strokeDasharray={`${dash} ${Math.max(0, c - dash)}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 70 70)"
            >
              <title>
                {item.name} · {item.value}m
              </title>
            </circle>
          );
          offset += length;
          return el;
        })}
        <text x="70" y="68" textAnchor="middle" className="share-total">
          {total}
        </text>
        <text x="70" y="84" textAnchor="middle" className="share-total-sub">
          {centerLabel}
        </text>
      </svg>
      <ul className="share-legend">
        {items.map((item, index) => (
          <li key={`${item.name}-${index}`}>
            <span
              className="share-swatch"
              style={{ background: MONO[index % MONO.length] }}
            />
            <span className="share-name" title={item.name}>
              {item.name}
            </span>
            <span className="share-figures">
              <strong>{formatMinutes(item.value)}</strong>
              <em>{item.detail ?? `${Math.round(item.share)}%`}</em>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function polar(cx: number, cy: number, radius: number, minutes: number) {
  const angle = (minutes / 1440) * Math.PI * 2 - Math.PI / 2;
  return {
    x: cx + radius * Math.cos(angle),
    y: cy + radius * Math.sin(angle),
  };
}

export function clockArc(
  cx: number,
  cy: number,
  radius: number,
  fromMin: number,
  toMin: number,
): string {
  let span = (toMin - fromMin + 1440) % 1440;
  if (span < 1) span = 1;
  if (span > 1438) {
    return `M ${cx - radius} ${cy} A ${radius} ${radius} 0 1 1 ${cx + radius} ${cy} A ${radius} ${radius} 0 1 1 ${cx - radius} ${cy}`;
  }
  const large = span > 720 ? 1 : 0;
  const start = polar(cx, cy, radius, fromMin);
  const end = polar(cx, cy, radius, fromMin + span);
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${large} 1 ${end.x} ${end.y}`;
}

export function parseClock(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return (parseInt(match[1], 10) % 24) * 60 + parseInt(match[2], 10);
}

export function ClockDial({
  first,
  last,
  peak,
  note,
}: {
  first: string | null;
  last: string | null;
  peak: number | null;
  note: string;
}) {
  const size = 190;
  const center = size / 2;
  const radius = 62;
  const fromMin = parseClock(first);
  const toMin = parseClock(last);
  const peakDot =
    peak != null ? polar(center, center, radius, peak * 60) : null;
  const labelAt = (hour: number) => {
    const at = polar(center, center, radius + 20, hour * 60);
    return { ...at, label: String(hour).padStart(2, "0") };
  };
  return (
    <div className="clock-wrap">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="clock-svg"
        role="img"
        aria-label={`Active window ${first ?? "?"} to ${last ?? "?"}`}
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(233,227,217,0.14)"
          strokeWidth={7}
        />
        {fromMin != null && toMin != null && (
          <path
            d={clockArc(center, center, radius, fromMin, toMin)}
            fill="none"
            stroke="#e9e3d9"
            strokeWidth={7}
            strokeLinecap="round"
          />
        )}
        {peakDot && (
          <circle
            cx={peakDot.x}
            cy={peakDot.y}
            r={5}
            fill="#f2ece1"
            stroke="#171512"
            strokeWidth={2}
          />
        )}
        {[0, 6, 12, 18].map((hour) => {
          const at = labelAt(hour);
          return (
            <text
              key={hour}
              x={at.x}
              y={at.y}
              textAnchor="middle"
              dominantBaseline="middle"
              className="clock-tick"
            >
              {at.label}
            </text>
          );
        })}
        <text x={center} y={center - 2} textAnchor="middle" className="clock-main">
          {first ?? "--:--"}
        </text>
        <text x={center} y={center + 16} textAnchor="middle" className="clock-sub">
          {last ? `to ${last}` : "no visits yet"}
        </text>
      </svg>
      <p className="clock-note">{note}</p>
    </div>
  );
}

export function HourBars({
  values,
  caption,
}: {
  values: number[];
  caption: string;
}) {
  const max = Math.max(1, ...values);
  const peak = values.indexOf(max);
  const showLabel = (hour: number) =>
    hour === 0 || hour === 6 || hour === 12 || hour === 18 || hour === 23;
  return (
    <div className="hourbars">
      <div className="hourbars-row" role="img" aria-label={caption}>
        {values.map((value, hour) => (
          <div key={hour} className="hourbar-cell">
            <div className="hourbar-track">
              <div
                className={`hourbar-fill${hour === peak && value > 0 ? " peak" : ""}`}
                style={{
                  transform: `scaleY(${Math.max(0.02, value / max)})`,
                }}
                title={`${String(hour).padStart(2, "0")}:00 · ${value}m`}
              />
            </div>
            <span className="hourbar-label">
              {showLabel(hour) ? String(hour).padStart(2, "0") : ""}
            </span>
          </div>
        ))}
      </div>
      <p className="hourbars-caption">{caption}</p>
    </div>
  );
}
