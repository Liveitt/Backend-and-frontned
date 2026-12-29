import { ApiError, api } from "./api";
import { localDateTimeIso } from "./utils";

/**
 * Transient failures (offline, timeout, rate limit, server restart) must not
 * burn the permanent-rejection attempt budget and lose a completed block.
 */
export function isRetryableFocusError(error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : 0;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

const PENDING_KEY = "liveit.focus.pending";
const PAUSED_KEY = "liveit.focus.paused";
const MAX_ATTEMPTS = 3;
const DAY_MS = 86_400_000;

function localDayNumber(ms: number): number {
  const date = new Date(ms);
  return Math.round(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS,
  );
}

/**
 * The backend refuses a focus block whose start date is more than two local
 * days away (phantom-session guard). Paused timers and pending logs can
 * outlive that window when a tab is closed over a long break, so callers use
 * these helpers to avoid posting a timestamp the server will always reject.
 */
export function focusStartOutsideWindow(
  startedAtMs: number,
  now = Date.now(),
): boolean {
  return Math.abs(localDayNumber(now) - localDayNumber(startedAtMs)) > 2;
}

/**
 * Keep a genuine block's minutes when its original start is too old to sync.
 *
 * Anchor to the block's real end when it is known (a completed block flushed
 * later), so a visit finished two days ago is logged on the day it ended
 * instead of being moved to the day the tab happened to reopen. If that
 * anchored start is still outside the server window, fall back to ending now.
 */
export function clampFocusStartToWindow(
  startedAtMs: number,
  minutes: number,
  now = Date.now(),
  endAtMs: number | null = null,
): number {
  if (!focusStartOutsideWindow(startedAtMs, now)) return startedAtMs;
  if (endAtMs !== null && Number.isFinite(endAtMs)) {
    const anchored = endAtMs - minutes * 60_000;
    if (!focusStartOutsideWindow(anchored, now)) return anchored;
  }
  return now - minutes * 60_000;
}

/**
 * Whether a lock returned by the backend belongs to this pending block.
 *
 * A stopped block clears its lock, but a block that was stopped and then
 * superseded by a new focus block still has a non-null `ends_at`. Checking
 * only that field logged the old block after its own deadline even though it
 * was stopped early. Compare the server-computed remaining time (so device
 * clock skew cancels out), falling back to the absolute deadline on payloads
 * that do not carry `remaining_seconds`. The technique label must match too.
 */
export function focusLockMatchesPending(
  pending: PendingFocus,
  lock: {
    ends_at_epoch_ms: number | null;
    remaining_seconds?: number;
    label?: string;
  } | null,
  now = Date.now(),
): boolean {
  if (!lock || lock.ends_at_epoch_ms == null) return false;
  const lockLabel = String(lock.label || "").trim();
  const pendingLabel = String(pending.label || "").trim();
  if (lockLabel && pendingLabel && lockLabel !== pendingLabel) return false;
  // Only compare relative remaining time while the lock is still active (> 0).
  // Expired locks always report `remaining_seconds: 0`, and flush runs after
  // `pending.endAt` (`expectedRemaining === 0`), so checking `>= 0` turned
  // `Math.abs(0 - 0) <= 120_000` into a rubber-stamp for stale expired locks.
  if (
    typeof lock.remaining_seconds === "number" &&
    Number.isFinite(lock.remaining_seconds) &&
    lock.remaining_seconds > 0
  ) {
    const expectedRemaining = Math.max(0, pending.endAt - now);
    const lockRemaining = lock.remaining_seconds * 1000;
    return Math.abs(lockRemaining - expectedRemaining) <= 120_000;
  }
  return Math.abs(lock.ends_at_epoch_ms - pending.endAt) <= 120_000;
}

export interface PendingFocus {
  /** Account that created this record, so another login cannot claim it. */
  ownerId?: string;
  /** Epoch ms when the focus block ends. */
  endAt: number;
  /** Full block length in minutes, exactly as the timer would log it. */
  minutes: number;
  /** Technique name, used as the session label. */
  label: string;
  /**
   * Epoch ms when the block originally started. Pauses freeze the remaining
   * countdown but must not move the session's start forward on every resume.
   */
  startedAt?: number;
  /** Failed POST attempts, so a permanently bad request stops retrying. */
  attempts?: number;
  /**
   * The timer reached zero here: a failed completion POST may be retried
   * even though the lock was already released, because the block really
   * did finish. Without this flag the flush treats the released lock as
   * an early stop and silently drops the block.
   */
  completed?: boolean;
}

export interface PausedFocus {
  /** Account that created this record, so another login cannot resume it. */
  ownerId?: string;
  techniqueId: string;
  phase: "focus" | "break";
  secondsLeft: number;
  /** Original start of the paused focus block, preserved across reloads. */
  startedAt?: number;
}

/** Remember the paused countdown so a reload or offline stop cannot lose it. */
export function rememberPausedFocus(paused: PausedFocus): boolean {
  try {
    window.localStorage.setItem(PAUSED_KEY, JSON.stringify(paused));
    return true;
  } catch {
    return false;
  }
}

export function clearPausedFocus(): void {
  try {
    window.localStorage.removeItem(PAUSED_KEY);
  } catch {
    /* private mode */
  }
}

export function readPausedFocus(): PausedFocus | null {
  try {
    const raw = window.localStorage.getItem(PAUSED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PausedFocus>;
    if (
      typeof parsed.secondsLeft !== "number" ||
      !Number.isFinite(parsed.secondsLeft) ||
      parsed.secondsLeft <= 0 ||
      typeof parsed.techniqueId !== "string" ||
      (parsed.phase !== "focus" && parsed.phase !== "break") ||
      (parsed.startedAt !== undefined &&
        (typeof parsed.startedAt !== "number" ||
          !Number.isFinite(parsed.startedAt))) ||
      (parsed.ownerId !== undefined && typeof parsed.ownerId !== "string")
    ) {
      window.localStorage.removeItem(PAUSED_KEY);
      return null;
    }
    return {
      ownerId: parsed.ownerId,
      techniqueId: parsed.techniqueId,
      phase: parsed.phase,
      secondsLeft: Math.floor(parsed.secondsLeft),
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Remember a running focus block so it can be logged even if the Focus
 * page unmounts before the countdown ends. Returns whether storage took
 * the record (false in private mode, where nothing can be recovered).
 */
export function rememberPendingFocus(pending: PendingFocus): boolean {
  try {
    window.localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}

export function clearPendingFocus(): void {
  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* private mode */
  }
}

/**
 * Read and remove the pending block in one step — the Focus page uses
 * this at completion so the shell's periodic flush cannot also log it.
 */
export function takePendingFocus(): PendingFocus | null {
  const pending = readPendingFocus();
  if (pending) clearPendingFocus();
  return pending;
}

export function readPendingFocus(): PendingFocus | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingFocus>;
    if (
      typeof parsed.endAt !== "number" ||
      !Number.isFinite(parsed.endAt) ||
      typeof parsed.minutes !== "number" ||
      !Number.isFinite(parsed.minutes) ||
      parsed.minutes <= 0 ||
      (parsed.startedAt !== undefined &&
        (typeof parsed.startedAt !== "number" ||
          !Number.isFinite(parsed.startedAt))) ||
      (parsed.ownerId !== undefined && typeof parsed.ownerId !== "string")
    ) {
      window.localStorage.removeItem(PENDING_KEY);
      return null;
    }
    return {
      ownerId: parsed.ownerId,
      endAt: parsed.endAt,
      minutes: parsed.minutes,
      label: typeof parsed.label === "string" ? parsed.label : "Focus",
      startedAt: parsed.startedAt,
      attempts: typeof parsed.attempts === "number" ? parsed.attempts : 0,
      completed: parsed.completed === true,
    };
  } catch {
    return null;
  }
}

/**
 * System notification for a finished focus block.
 *
 * Nothing here requests permission: the Focus page asks on Start (a real
 * user gesture), and this fires only when permission was granted. The
 * in-page toast still covers the case where permission was declined.
 */
export function notifyFocusComplete(minutes: number, label: string): void {
  try {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    new Notification("Focus block complete", {
      body: `${minutes} minutes of ${label} logged.`,
      tag: "liveit-focus-complete",
    });
  } catch {
    /* Some platforms throw on construction; the toast already covered it. */
  }
}

/**
 * Log a focus block whose timer is no longer mounted.
 *
 * The countdown lives on the Focus page, but the block itself ends on
 * wall-clock time. Navigating to another page, closing the tab or a
 * mid-session deploy all used to drop the completed session silently —
 * focus history, streaks and goal days missed it. The app shell runs this
 * on a short interval; a block that has not finished yet is left alone.
 */
let flushing = false;

export async function flushPendingFocus(): Promise<void> {
  if (flushing) return;
  const pending = readPendingFocus();
  if (!pending || Date.now() < pending.endAt) return;
  if ((pending.attempts ?? 0) >= MAX_ATTEMPTS) {
    clearPendingFocus();
    return;
  }
  flushing = true;
  // Clear before posting so a second tab cannot log the same block too.
  clearPendingFocus();
  // Only a block that already completed or whose live lock we confirmed may
  // skip the early-stop guard on retry. If the lock read itself fails, keeping
  // `completed` false makes the retry check again instead of logging a block
  // the popup or phone stopped early.
  let confirmedActive = pending.completed === true;
  try {
    // A block the Focus page saw reach zero must be logged even though
    // the completion path already released the lock: a failed POST here
    // is a retry, not an early stop. Otherwise an explicit stop clears
    // `ends_at` and a block stopped from the popup or the phone must not
    // be reported as a full block later.
    if (!pending.completed) {
      const lock = await api<{
        ends_at_epoch_ms: number | null;
        remaining_seconds?: number;
        label?: string;
      }>("/focus/lock");
      if (!focusLockMatchesPending(pending, lock)) return;
      confirmedActive = true;
    }
    const rawStartedAt =
      pending?.startedAt ??
      (pending?.endAt != null ? pending.endAt - pending.minutes * 60_000 : Date.now() - pending.minutes * 60_000);
    await api("/focus-sessions", {
      method: "POST",
      body: JSON.stringify({
        minutes: pending.minutes,
        label: pending.label,
        started_at: localDateTimeIso(
          clampFocusStartToWindow(
            rawStartedAt,
            pending.minutes,
            Date.now(),
            pending.endAt ?? null,
          ),
        ),
      }),
    });
    notifyFocusComplete(pending.minutes, pending.label);
    window.dispatchEvent(new Event("liveit:focus-logged"));
  } catch (error) {
    // Put it back so the next tick retries. Count only permanent rejections
    // against the attempt budget: a laptop offline for a few seconds used to
    // hit MAX_ATTEMPTS and delete a genuinely completed block before the
    // network returned. Mark it completed only once the lock check succeeded
    // (or it already had): a later stop must not make a genuinely finished
    // block look like an early stop, but a failed lock read must still be
    // re-checked. Do not overwrite a newer focus block if the user already
    // started one while this request failed.
    if (readPendingFocus() === null) {
      rememberPendingFocus({
        ...pending,
        completed: confirmedActive,
        attempts: isRetryableFocusError(error)
          ? (pending.attempts ?? 0)
          : (pending.attempts ?? 0) + 1,
      });
    }
  } finally {
    flushing = false;
  }
}
