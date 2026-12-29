import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { ApiError, api } from "./api";
import { localTodayIso } from "./utils";

interface ApiState<T> {
  data: T | null;
  error: string | null;
  errorStatus: number | null;
  loading: boolean;
  /** Local epoch ms when `data` was fetched or mutated (preserves age across cache hits). */
  updatedAt: number | null;
  reload: () => void;
  /**
   * Update the cached response without a roundtrip. Use it for optimistic
   * mutations so a click paints immediately and the next mount still agrees
   * with what is on screen.
   */
  mutate: (updater: T | ((previous: T | null) => T | null)) => void;
}

/**
 * Tab switches remount pages. Keeping the last successful response by path
 * lets those pages paint immediately instead of flashing a skeleton on every
 * visit, while the request still revalidates in the background.
 *
 * The cache is deliberately memory-only. Responses can contain the user's
 * plan, goals, focus history and profile, so writing them to localStorage or
 * sessionStorage would leave readable data on disk after the tab closes and
 * on a shared device after sign-out. Nothing here is a credential, but there
 * is no reason to persist it either.
 */
const cache = new Map<string, unknown>();
const cacheTime = new Map<string, number>();

// Relative-day endpoints (`/report?days=1`, `/browser?days=...`, `/goals`, …)
// mean a different window after local midnight even though the path is the
// same. Namespace cached responses by the same day sent in X-Liveit-Date so
// yesterday's data can never be painted as today's (especially offline).
function cacheKey(path: string): string {
  return `${localTodayIso()}:${path}`;
}

// Older builds persisted every response under these prefixes. Remove anything
// they left behind so an upgrade does not keep stale user data on disk.
const LEGACY_PREFIXES = ["liveit:api:", "liveit:ts:"];

function purgeLegacyCache() {
  try {
    const stale: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && LEGACY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        stale.push(key);
      }
    }
    for (const key of stale) window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable (private mode) */
  }
}

if (typeof window !== "undefined") purgeLegacyCache();

const cacheListeners = new Set<() => void>();
let cacheUser: string | null = null;

/** Which account the current cache belongs to, if known. */
export function apiCacheUser(): string | null {
  return cacheUser;
}

export function setApiCacheUser(userId: string | null) {
  cacheUser = userId;
}

export function clearApiCache() {
  cache.clear();
  cacheTime.clear();
  // Mounted hooks must drop the data they already rendered, not just the
  // module cache, or an account switch can keep the old account's pages.
  for (const listener of cacheListeners) listener();
}

let listening = false;
if (typeof window !== "undefined" && !listening) {
  listening = true;
  window.addEventListener("liveit:unauthorized", () => clearApiCache());

  // A tab left open past local midnight keeps yesterday's "today" data on
  // screen: useApi only refetches when its path, nonce or cache epoch
  // changes. Watch the same calendar day api() sends in X-Liveit-Date and
  // tell every mounted hook to revalidate when it rolls over. The interval
  // covers a sleeping timer; visibility/focus catches a laptop waking the
  // morning after.
  let currentDay = localTodayIso();
  const checkDayRollover = () => {
    const today = localTodayIso();
    if (today === currentDay) return;
    currentDay = today;
    clearApiCache();
    window.dispatchEvent(new Event("liveit:day-changed"));
  };
  window.setInterval(checkDayRollover, 30_000);
  window.addEventListener("focus", checkDayRollover);
  document.addEventListener("visibilitychange", checkDayRollover);
}

function readInitialCached<T>(path: string): T | null {
  const memoized = cache.get(cacheKey(path)) as T | undefined;
  return memoized === undefined ? null : memoized;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), ' +
  'input:not([disabled]), select:not([disabled]), ' +
  '[tabindex]:not([tabindex="-1"])';

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((element) => element.getClientRects().length > 0);
}

/**
 * Keep keyboard focus inside an open modal dialog.
 *
 * The dialogs declare `aria-modal="true"` and lock the body scroll, but
 * without a trap Tab walks straight into the page behind the backdrop,
 * and most of them never moved focus in at all — so screen-reader and
 * keyboard users start on background content. Focus moves into the first
 * control on open and returns to the opener on close.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active) return;
    const container = ref.current;
    if (!container) return;
    const opener = document.activeElement as HTMLElement | null;

    const focusFirst = () => {
      if (document.activeElement && container.contains(document.activeElement)) {
        return;
      }
      const items = focusableWithin(container);
      (items[0] ?? container).focus();
    };
    const timer = window.setTimeout(focusFirst, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusableWithin(container);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement as HTMLElement | null;
      const inside = !!current && container.contains(current);
      if (event.shiftKey) {
        if (!inside || current === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [ref, active]);
}

export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(() =>
    path ? readInitialCached<T>(path) : null,
  );
  const [updatedAt, setUpdatedAt] = useState<number | null>(() =>
    path ? (cacheTime.get(cacheKey(path)) ?? null) : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(() =>
    path ? readInitialCached<T>(path) === null : false,
  );
  const [nonce, setNonce] = useState(0);
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const dataRef = useRef<T | null>(data);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const mutate = useCallback(
    (updater: T | ((previous: T | null) => T | null)) => {
      if (!path) return;
      const key = cacheKey(path);
      const previous =
        dataRef.current ?? (cache.get(key) as T | undefined) ?? null;
      const next =
        typeof updater === "function"
          ? (updater as (previous: T | null) => T | null)(previous)
          : updater;
      if (next === null) return;
      const now = Date.now();
      dataRef.current = next;
      cache.set(key, next);
      cacheTime.set(key, now);
      setData(next);
      setUpdatedAt(now);
    },
    [path],
  );

  useEffect(() => {
    const bump = () => setCacheEpoch((value) => value + 1);
    cacheListeners.add(bump);
    return () => {
      cacheListeners.delete(bump);
    };
  }, []);

  useEffect(() => {
    if (!path) {
      dataRef.current = null;
      setData(null);
      setUpdatedAt(null);
      setError(null);
      setErrorStatus(null);
      setLoading(false);
      return;
    }

    let alive = true;
    const key = cacheKey(path);
    const previous = cache.get(key) as T | undefined;
    const cached = previous === undefined ? null : previous;

    if (cached !== null) {
      // Paint the last known response immediately, then revalidate.
      dataRef.current = cached;
      setData(cached);
      setUpdatedAt(cacheTime.get(key) ?? null);
      setLoading(false);
    } else {
      // Never leave another range's, day's or account's data on screen.
      dataRef.current = null;
      setData(null);
      setUpdatedAt(null);
      setLoading(true);
    }
    setError(null);
    setErrorStatus(null);

    // A deploy restart, a cold start or a brief network blip can make one
    // request fail with a network error or a 5xx. Retry a few times with
    // backoff before showing an error card, so the page heals itself instead
    // of asking the person to press "Try again" after a couple of seconds.
    const MAX_RETRIES = 3;
    let retryTimer = 0;
    const load = (attempt: number) => {
      api<T>(path)
        .then((result) => {
          if (!alive) return;
          const now = Date.now();
          cache.set(key, result);
          cacheTime.set(key, now);
          dataRef.current = result;
          setData(result);
          setUpdatedAt(now);
          setLoading(false);
        })
        .catch((cause: Error) => {
          if (!alive) return;
          const status = cause instanceof ApiError ? cause.status : 0;
          const transient = status === 0 || status >= 500 || status === 429;
          if (transient && attempt < MAX_RETRIES) {
            retryTimer = window.setTimeout(
              () => {
                if (alive) load(attempt + 1);
              },
              1200 * 2 ** attempt,
            );
            return;
          }
          setLoading(false);
          // Keep showing the last good response instead of replacing it with
          // an error screen while the backend is briefly busy.
          if (cached !== null) return;
          setError(cause.message);
          setErrorStatus(status);
        });
    };
    load(0);

    // If the connection returns while the page is on an error state, retry
    // without waiting for a manual reload. The same bump re-runs every
    // day-scoped query when the local calendar day changes under a
    // long-lived tab.
    const onOnline = () => setNonce((value) => value + 1);
    window.addEventListener("online", onOnline);
    window.addEventListener("liveit:day-changed", onOnline);

    return () => {
      alive = false;
      window.clearTimeout(retryTimer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("liveit:day-changed", onOnline);
    };
  }, [path, nonce, cacheEpoch]);

  return { data, error, errorStatus, loading, updatedAt, reload, mutate };
}
