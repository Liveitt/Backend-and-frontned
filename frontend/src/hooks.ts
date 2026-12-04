import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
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

export function clearApiCache() {
  cache.clear();
  clearCachedStorage();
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

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    let alive = true;
    const previous = cache.get(path) as T | undefined;
    const cached =
      previous !== undefined
        ? previous
        : getCachedFromStorage<T>(path).data;

    if (cached !== null) {
      // Paint the last known response immediately, then revalidate.
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    api<T>(path)
      .then((result) => {
        if (!alive) return;
        cache.set(path, result);
        setCachedInStorage(path, result);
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
  }, [path, nonce]);

  return { data, error, loading, reload };
}
