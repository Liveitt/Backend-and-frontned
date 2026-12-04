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
const CACHE_PREFIX = "liveit:api:";
const CACHE_TIMESTAMP_PREFIX = "liveit:ts:";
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
      if (key.startsWith(CACHE_PREFIX) || key.startsWith(CACHE_TIMESTAMP_PREFIX)) {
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

export function useApi<T>(path: string | null): ApiState<T> {
  const memCached = path ? (cache.get(path) as T | undefined) : undefined;
  
  // Try localStorage first if no memory cache
  const { data: storageCached, isStale } = !memCached && path 
    ? getCachedFromStorage<T>(path) 
    : { data: null, isStale: true };
    
  const initialData = memCached ?? storageCached;
  
  const [data, setData] = useState<T | null>(() => initialData ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path) && !initialData);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    let alive = true;
    const previous = cache.get(path) as T | undefined;
    
    if (previous !== undefined) {
      setData(previous);
      setLoading(false);
    } else if (storageCached && !isStale) {
      // Use fresh cached data, but still fetch in background
      setData(storageCached);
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
        // Keep showing the last good response instead of replacing it with an
        // error screen while the backend is briefly busy.
        if (previous !== undefined || storageCached) {
          setLoading(false);
          return;
        }
        setError(cause.message);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [path, nonce, isStale, storageCached]);

  return { data, error, loading, reload };
}
