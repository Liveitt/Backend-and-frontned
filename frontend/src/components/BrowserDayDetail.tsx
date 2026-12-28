import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import {
  Clock3,
  Globe2,
  MousePointerClick,
  Sunrise,
  Sunset,
  Timer,
  X,
} from "lucide-react";
import type { BrowserReport } from "../types";
import { useFocusTrap } from "../hooks";
import { formatMinutes, formatNumber, longDate } from "../utils";
import { lockBodyScroll, unlockBodyScroll } from "../scrollLock";

function clock(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * The day report for one square of the Home browse map. Everything shown
 * comes from the browser report the page already loaded, so opening it
 * never waits on the network.
 */
export function BrowserDayDetail({
  date,
  report,
  onClose,
}: {
  date: string;
  report: BrowserReport;
  onClose: () => void;
}) {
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

  const day = report.daily.find((row) => row.date === date);
  const dayTimeline = report.timeline.find((row) => row.date === date);
  const sessions = dayTimeline?.sessions ?? [];
  const hasDay = !!day && (day.minutes > 0 || day.opens > 0);
  const avg = report.summary.active_daily_avg_minutes;
  const delta =
    hasDay && avg > 0
      ? Math.round(((day.minutes - avg) / avg) * 100)
      : null;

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
            <span className="eyebrow">Browsing day</span>
            <h2 id="day-modal-title" className="day-modal-title">
              {longDate(date)}
            </h2>
            {hasDay && (
              <p className="day-modal-sub">
                {formatMinutes(day.minutes)} browsing · {formatNumber(day.opens)}{" "}
                check-ins
                {sessions.length > 0 ? ` · ${sessions.length} sessions` : ""}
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

        {!hasDay ? (
          <div className="day-modal-empty">
            <p>Nothing was recorded for this day.</p>
            <span>
              Site time lands here once you browse on this date — hostnames
              only, never full URLs.
            </span>
          </div>
        ) : (
          <div className="day-modal-body">
            <div className="day-detail-stats">
              <div>
                <Globe2 size={14} />
                <span>Browsing</span>
                <strong>{formatMinutes(day.minutes)}</strong>
              </div>
              <div>
                <MousePointerClick size={14} />
                <span>Check-ins</span>
                <strong>{formatNumber(day.opens)}</strong>
              </div>
              <div>
                <Sunrise size={14} />
                <span>First check-in</span>
                <strong>{clock(day.first_open)}</strong>
              </div>
              <div>
                <Sunset size={14} />
                <span>Last close</span>
                <strong>{clock(day.last_close)}</strong>
              </div>
              <div>
                <Timer size={14} />
                <span>Sessions</span>
                <strong>{sessions.length > 0 ? sessions.length : "—"}</strong>
              </div>
              <div>
                <Clock3 size={14} />
                <span>Vs your average</span>
                <strong>
                  {delta === null
                    ? "—"
                    : delta === 0
                      ? "on average"
                      : delta > 0
                        ? `+${delta}%`
                        : `${delta}%`}
                </strong>
              </div>
            </div>

            {sessions.length > 0 && (
              <section className="day-modal-section">
                <div className="day-modal-section-head">
                  <div>
                    <h3>Sessions</h3>
                    <p>
                      First check-in to last close, in order ·{" "}
                      {formatMinutes(
                        sessions.reduce(
                          (sum, session) =>
                            sum +
                            (session.seconds != null
                              ? session.seconds / 60
                              : session.minutes),
                          0,
                        ),
                      )}{" "}
                      logged
                    </p>
                  </div>
                </div>
                <ul className="day-session-list">
                  {sessions.map((session, index) => (
                    <li key={`${session.start}-${index}`}>
                      <span className="day-session-app">{session.app_name}</span>
                      <span className="day-session-time">
                        {clock(session.start)} → {clock(session.end)}
                      </span>
                      <span className="day-session-duration">
                        {session.seconds != null && session.seconds < 60
                          ? `${session.seconds}s`
                          : formatMinutes(session.minutes)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {sessions.length === 0 && (
              <p className="day-modal-note">
                <Clock3 size={12} /> Session detail is kept for the last 14
                days — the totals above cover the full period.
              </p>
            )}
            <p className="day-modal-note">
              <Clock3 size={12} /> The daily total can differ slightly from the
              session sum when visits are rounded or capped.
            </p>
            <p className="day-modal-note">
              <Globe2 size={12} /> Hostnames only — Liveit never records full
              URLs.
            </p>
          </div>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
