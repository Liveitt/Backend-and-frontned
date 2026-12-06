import { Globe2, RefreshCw, Smartphone } from "lucide-react";
import { SoonTag } from "./SoonTag";
import type { SetupStatus } from "../types";
import { localTodayIso, shortDate } from "../utils";

function syncLabel(
  iso: string | null | undefined,
  serverToday: string | undefined,
): string {
  if (!iso) return "never";
  // Prefer the server's own "today": the backend's day buckets use its
  // timezone, and comparing to the browser's date flipped "synced today" to
  // a stale date around midnight (or whenever the timezones differed).
  const today = serverToday || localTodayIso();
  return iso === today ? "today" : shortDate(iso);
}

export function TrackerStatus({
  status,
  onRefresh,
  refreshing = false,
  error = false,
}: {
  status: SetupStatus | null;
  onRefresh: () => void;
  refreshing?: boolean;
  error?: boolean;
}) {
  const phone = status?.phone;
  const browser = status?.browser;
  const idleLabel = error ? "couldn't check" : "checking…";
  const serverToday = status?.today;

  return (
    <div className="tracker-strip" role="status" aria-live="polite">
      <div className={`tracker-chip${phone?.connected ? " on" : ""}`}>
        <Smartphone size={14} aria-hidden="true" />
        <span>Phone</span>
        <SoonTag />
        <strong>
          {!status
            ? idleLabel
            : phone?.connected
              ? `synced ${syncLabel(phone.last_day, serverToday)}`
              : "not connected"}
        </strong>
      </div>
      <div className={`tracker-chip${browser?.connected ? " on" : ""}`}>
        <Globe2 size={14} aria-hidden="true" />
        <span>Browser</span>
        <strong>
          {!status
            ? idleLabel
            : browser?.connected
              ? `synced ${syncLabel(browser.last_day, serverToday)}`
              : "not connected"}
        </strong>
      </div>
      <button
        type="button"
        className="btn tracker-refresh"
        onClick={onRefresh}
        disabled={refreshing}
      >
        <RefreshCw size={13} /> Refresh
      </button>
    </div>
  );
}
