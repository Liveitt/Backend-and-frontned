import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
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
 * Additionally, we use localStorage for persistence across sessions so users
 * see data instantly even on first page load.
 */
const cache = new Map<string, unknown>();
const CACHE_ROOT = "liveit:api:";
const TIMESTAMP_ROOT = "liveit:ts:";
// A cached response from an older deploy can have a different shape and crash
// the page when it is painted before the fresh request returns. Namespacing by
// build keeps every deploy on its own cache.
const BUILD =
  (import.meta.env.VITE_BUILD_SHA as string | undefined)?.slice(0, 12) || "dev";
const CACHE_PREFIX = `${CACHE_ROOT}${BUILD}:`;
const CACHE_TIMESTAMP_PREFIX = `${TIMESTAMP_ROOT}${BUILD}:`;
const STALE_AFTER_MS = 5 * 60 * 1000; // 5 minutes

function getCachedFromStorage<T>(path: string): { data: T | null; isStale: boolean } {
  try {
    const cached = window.localStorage.getItem(CACHE_PREFIX + path);
    const timestamp = window.localStorage.getItem(CACHE_TIMESTAMP_PREFIX + path);
    
    if (!cached) return { data: null, isStale: true };
    
    const isStale = !timestamp || (Date.now() - Number(timestamp)) > STALE_AFTER_MS;
    return { data: JSON.parse(cached) as T, isStale };
  } catch {
    return { data: null, isStale: true };
  }
}

function setCachedInStorage<T>(path: string, data: T) {
  try {
    window.localStorage.setItem(CACHE_PREFIX + path, JSON.stringify(data));
    window.localStorage.setItem(CACHE_TIMESTAMP_PREFIX + path, String(Date.now()));
  } catch {
    // Storage might be full or unavailable in private mode
  }
}

function clearCachedStorage() {
  try {
    const keys = Object.keys(window.localStorage);
    for (const key of keys) {
      if (key.startsWith(CACHE_ROOT) || key.startsWith(TIMESTAMP_ROOT)) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore errors
  }
}

const cacheListeners = new Set<() => void>();
const CACHE_USER_KEY = `${CACHE_ROOT}user`;

/** Which account the current cache belongs to, if known. */
export function apiCacheUser(): string | null {
  try {
    return window.localStorage.getItem(CACHE_USER_KEY);
  } catch {
    return null;
  }
}

export function setApiCacheUser(userId: number | null) {
  try {
    if (userId === null) window.localStorage.removeItem(CACHE_USER_KEY);
    else window.localStorage.setItem(CACHE_USER_KEY, String(userId));
  } catch {
    /* private mode */
  }
}

export function clearApiCache() {
  cache.clear();
  clearCachedStorage();
  // Mounted hooks must drop the data they already rendered, not just the
  // module cache, or an account switch can keep the old account's pages.
  for (const listener of cacheListeners) listener();
}

let listening = false;
if (typeof window !== "undefined" && !listening) {
  listening = true;
  window.addEventListener("liveit:unauthorized", () => clearApiCache());
}

function readInitialCached<T>(path: string): T | null {
  const memoized = cache.get(path) as T | undefined;
  if (memoized !== undefined) return memoized;
  return getCachedFromStorage<T>(path).data;
}

export function useApi<T>(path: string | null): ApiState<T> {
  const [data, setData] = useState<T | null>(() =>
    path ? readInitialCached<T>(path) : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() =>
    path ? readInitialCached<T>(path) === null : false,
  );
  const [nonce, setNonce] = useState(0);
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const lastPath = useRef<string | null>(path);
  const lastEpoch = useRef(cacheEpoch);
  const dataRef = useRef<T | null>(data);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  const mutate = useCallback(
    (updater: T | ((previous: T | null) => T | null)) => {
      if (!path) return;
      const previous =
        dataRef.current ?? (cache.get(path) as T | undefined) ?? null;
      const next =
        typeof updater === "function"
          ? (updater as (previous: T | null) => T | null)(previous)
          : updater;
      if (next === null) return;
      dataRef.current = next;
      cache.set(path, next);
      setCachedInStorage(path, next);
      setData(next);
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
      lastPath.current = null;
      dataRef.current = null;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    let alive = true;
    const pathChanged = lastPath.current !== path;
    const epochChanged = lastEpoch.current !== cacheEpoch;
    lastPath.current = path;
    lastEpoch.current = cacheEpoch;
    const previous = cache.get(path) as T | undefined;
    const cached =
      previous !== undefined
        ? previous
        : getCachedFromStorage<T>(path).data;

    if (cached !== null) {
      // Paint the last known response immediately, then revalidate.
      dataRef.current = cached;
      setData(cached);
      setLoading(false);
    } else {
      // Never leave another range's or account's data on screen.
      if (pathChanged || epochChanged) {
        dataRef.current = null;
        setData(null);
      }
      setLoading(true);
    }
    setError(null);

    api<T>(path)
      .then((result) => {
        if (!alive) return;
        cache.set(path, result);
        setCachedInStorage(path, result);
        dataRef.current = result;
        setData(result);
        setLoading(false);
      })
      .catch((cause: Error) => {
        if (!alive) return;
        setLoading(false);
        // Keep showing the last good response instead of replacing it with an
        // error screen while the backend is briefly busy.
        if (cached !== null) return;
        setError(cause.message);
      });

    return () => {
      alive = false;
    };
  }, [path, nonce, cacheEpoch]);

  return { data, error, loading, reload, mutate };
}
