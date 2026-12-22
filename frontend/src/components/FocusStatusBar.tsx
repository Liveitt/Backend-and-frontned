import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Flame, ShieldCheck } from "lucide-react";
import { useApi } from "../hooks";
import type { FocusLockResponse } from "../types";

function lockDeadline(
  lock: FocusLockResponse | null,
  now: number,
): number | null {
  if (!lock?.active) return null;
  // Prefer the server's relative countdown so device clock skew cancels out.
  // A finite value, including zero, is authoritative; only fall back to the
  // absolute server deadline on older payloads that omit it.
  const remaining = lock.remaining_seconds;
  if (typeof remaining === "number" && Number.isFinite(remaining)) {
    return now + Math.max(0, remaining) * 1000;
  }
  return lock.ends_at_epoch_ms ?? null;
}

function remainingText(endsAt: number | null, now: number): string {
  if (endsAt == null) return "until you stop";
  const seconds = Math.max(0, Math.round((endsAt - now) / 1000));
  if (seconds <= 0) return "ending…";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function FocusStatusBar() {
  const location = useLocation();
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const [now, setNow] = useState(Date.now());
  // Anchor relative remaining_seconds to when this response was fetched so
  // cached /focus/lock hits never push the countdown forward by cache age.
  const deadline = useMemo(
    () => lockDeadline(lock.data, lock.updatedAt ?? Date.now()),
    [lock.data, lock.updatedAt],
  );

  useEffect(() => {
    if (!lock.data?.active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [lock.data?.active]);

  useEffect(() => {
    // Poll even while the lock is off: focus can start on the Focus page or
    // another tab, and this bar lives in the shell and never remounts.
    const timer = window.setInterval(() => lock.reload(), 20_000);
    const onChange = () => lock.reload();
    window.addEventListener("liveit:focus-lock-changed", onChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("liveit:focus-lock-changed", onChange);
    };
  }, [lock.reload]);

  if (!lock.data?.active || location.pathname === "/app/focus") return null;

  const apps = lock.data.allowed?.length ?? 0;
  const sites = lock.data.allowed_domains?.length ?? 0;

  return (
    <div className="focus-status-bar" role="status">
      <span className="focus-status-icon">
        <ShieldCheck size={14} />
      </span>
      <div className="focus-status-copy">
        <strong>
          <Flame size={11} /> {lock.data.label || "Focus"} is active
        </strong>
        <span>
          {remainingText(deadline, now)} left · {apps} app
          {apps === 1 ? "" : "s"} and {sites} site{sites === 1 ? "" : "s"}{" "}
          exempt
        </span>
      </div>
      <Link to="/app/focus" className="focus-status-link">
        Open focus
      </Link>
    </div>
  );
}
