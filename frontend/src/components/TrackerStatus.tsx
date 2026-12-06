import { Globe2, RefreshCw, Smartphone } from "lucide-react";
import { SoonTag } from "./SoonTag";
import type { SetupStatus } from "../types";
import { localTodayIso, shortDate } from "../utils";

function syncLabel(iso: string | null | undefined): string {
  if (!iso) return "never";
  // Local date, not UTC: around midnight the UTC date is still yesterday,
  // which flipped "synced today" to a stale date label.
  const today = localTodayIso();
  return iso === today ? "today" : shortDate(iso);
}

export function TrackerStatus({
  status,
  onRefresh,
  refreshing = false,
}: {
  status: SetupStatus | null;
  onRefresh: () => void;
  refreshing?: boolean;
}) {
  const phone = status?.phone;
  const browser = status?.browser;

  return (
    <div className="tracker-strip" role="status" aria-live="polite">
      <div className={`tracker-chip${phone?.connected ? " on" : ""}`}>
        <Smartphone size={14} aria-hidden="true" />
        <span>Phone</span>
        <SoonTag />
        <strong>
          {!status
            ? "checking…"
            : phone?.connected
              ? `synced ${syncLabel(phone.last_day)}`
              : "not connected"}
        </strong>
      </div>
      <div className={`tracker-chip${browser?.connected ? " on" : ""}`}>
        <Globe2 size={14} aria-hidden="true" />
        <span>Browser</span>
        <strong>
          {!status
            ? "checking…"
            : browser?.connected
              ? `synced ${syncLabel(browser.last_day)}`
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
