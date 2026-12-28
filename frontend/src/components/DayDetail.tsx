import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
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
import {
  Clock3,
  Film,
  MonitorSmartphone,
  MousePointerClick,
  Smartphone,
  Target,
  Timer,
  X,
} from "lucide-react";
import { AppIcon } from "./AppIcon";
import { CategoryBreakdown } from "./CategoryBreakdown";
import { useApi, useFocusTrap } from "../hooks";
import type { DayDetailResponse } from "../types";
import { formatMinutes, formatNumber, longDate, pad } from "../utils";
import { lockBodyScroll, unlockBodyScroll } from "../scrollLock";

const axisTick = { fill: "#938a7d", fontSize: 11 };

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DayTip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <strong>{`${pad(Number(label))}:00`}</strong>
      {payload.map((item: any) => (
        <span key={item.dataKey}>
          <i style={{ background: item.fill ?? item.color ?? "#938a7d" }} />
          {item.name}: {formatMinutes(item.value)}
        </span>
      ))}
    </div>
  );
}

export function DayDetail({
  date,
  onClose,
}: {
  date: string;
  onClose: () => void;
}) {
  const detail = useApi<DayDetailResponse>(`/day/${date}`);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const modals = document.querySelectorAll("[data-modal-open]");
      if (modals.length > 0 && modals[modals.length - 1] !== backdropRef.current) {
        return;
      }
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    const focusBefore = document.activeElement as HTMLElement | null;
    lockBodyScroll();
    window.addEventListener("keydown", onKey);
    return () => {
      unlockBodyScroll();
      window.removeEventListener("keydown", onKey);
      focusBefore?.focus?.();
    };
  }, []);

  const data = detail.data;
  const summary = data?.summary;
  const focusShare = summary
    ? Math.min(100, (summary.focus_app_minutes / 1440) * 100)
    : 0;
  const screenShare = summary
    ? Math.min(100 - focusShare, (summary.screen_minutes / 1440) * 100)
    : 0;

  return createPortal(
    <motion.div
      ref={backdropRef}
      className="day-modal-backdrop"
      data-modal-open
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      role="presentation"
    >
      <motion.div
        className="day-modal"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-modal-title"
        initial={{ opacity: 0, y: 14, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.99 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="day-modal-head">
          <div>
            <span className="eyebrow">Day report</span>
            <h2 id="day-modal-title" className="day-modal-title">
              {longDate(date)}
            </h2>
            {summary && (
              <p className="day-modal-sub">
                {formatMinutes(summary.phone_minutes)} on the phone ·{" "}
                {formatMinutes(summary.focus_minutes)} focus ·{" "}
                {formatNumber(summary.opens)} opens
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-icon day-modal-close"
            onClick={onClose}
            aria-label="Close day report"
          >
            <X size={16} />
          </button>
        </header>

        {detail.loading && !data ? (
          <p className="empty-note">Reading the day…</p>
        ) : detail.error && !data ? (
          <p className="empty-note">{detail.error}</p>
        ) : !data || !summary || !data.has_data ? (
          <div className="day-modal-empty">
            <p>Nothing was recorded for this day.</p>
            <span>
              Browser time and focus sessions appear here after the extension syncs.
            </span>
          </div>
        ) : (
          <div className="day-modal-body">
            <div className="day-detail-stats">
              <div>
                <Smartphone size={14} />
                <span>Phone</span>
                <strong>{formatMinutes(summary.phone_minutes)}</strong>
              </div>
              <div>
                <Target size={14} />
                <span>Focus apps</span>
                <strong>{formatMinutes(summary.focus_app_minutes)}</strong>
              </div>
              <div>
                <MonitorSmartphone size={14} />
                <span>Other screen</span>
                <strong>{formatMinutes(summary.screen_minutes)}</strong>
              </div>
              <div>
                <Timer size={14} />
                <span>Focus total</span>
                <strong>{formatMinutes(summary.focus_minutes)}</strong>
              </div>
              <div>
                <Film size={14} />
                <span>Reels</span>
                <strong>{formatNumber(summary.reels)}</strong>
              </div>
              <div>
                <MousePointerClick size={14} />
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

            <section className="day-modal-section">
              <div className="day-modal-section-head">
                <div>
                  <h3>Hour by hour</h3>
                  <p>Phone minutes recorded at each hour</p>
                </div>
              </div>
              <div className="day-modal-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.hourly}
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
                      content={<DayTip />}
                      cursor={{ fill: "rgba(233, 227, 217, 0.05)" }}
                    />
                    <Bar
                      dataKey="screen"
                      name="Phone"
                      fill="#b7ad9e"
                      radius={[3, 3, 1, 1]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="day-modal-section">
              <div className="day-modal-section-head">
                <div>
                  <h3>Apps</h3>
                  <p>Everything recorded on this day</p>
                </div>
                <span className="badge">{data.apps.length}</span>
              </div>
              <div className="day-app-list">
                {data.apps.map((app) => (
                  <div className="day-app-row" key={app.package}>
                    <AppIcon pkg={app.package} size={28} />
                    <div className="day-app-body">
                      <div className="day-app-top">
                        <strong>
                          {app.app_name}
                          {app.focus && <em className="focus-tag">focus</em>}
                        </strong>
                        <span>{formatMinutes(app.minutes)}</span>
                      </div>
                      <div className="day-app-meta">
                        <span>
                          {app.category} · {formatNumber(app.opens)} opens
                        </span>
                        {app.reels > 0 && (
                          <span>{formatNumber(app.reels)} reels</span>
                        )}
                        <span>{app.share_pct}% of app time</span>
                      </div>
                    </div>
                  </div>
                ))}
                {data.apps.length === 0 && (
                  <p className="empty-note">No app rows for this day.</p>
                )}
              </div>
            </section>

            <section className="day-modal-section">
              <div className="day-modal-section-head">
                <div>
                  <h3>By category</h3>
                  <p>Where the day went, grouped</p>
                </div>
              </div>
              <CategoryBreakdown
                categories={data.categories}
                compact
                suffix=""
                perDay={false}
              />
            </section>

            {data.sessions.length > 0 && (
              <section className="day-modal-section">
                <div className="day-modal-section-head">
                  <div>
                    <h3>Recent sessions</h3>
                    <p>Opened → closed, latest first</p>
                  </div>
                </div>
                <ul className="day-session-list">
                  {data.sessions.map((session, index) => (
                    <li key={`${session.start}-${index}`}>
                      <span className="day-session-app">
                        {session.app_name}
                        {session.focus && <em className="focus-tag">focus</em>}
                      </span>
                      <span className="day-session-time">
                        {clock(session.start)} → {clock(session.end)}
                      </span>
                      <span className="day-session-duration">
                        {formatMinutes(session.minutes)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <p className="day-modal-note">
              <Clock3 size={12} /> Focus apps are counted as focus, not other
              screen time.
            </p>
          </div>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
