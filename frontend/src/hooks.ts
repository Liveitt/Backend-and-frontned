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
 */
const cache = new Map<string, unknown>();

export function clearApiCache() {
  cache.clear();
}

let listening = false;
if (typeof window !== "undefined" && !listening) {
  listening = true;
  window.addEventListener("liveit:unauthorized", () => cache.clear());
}

export function useApi<T>(path: string | null): ApiState<T> {
  const cached = path ? (cache.get(path) as T | undefined) : undefined;
  const [data, setData] = useState<T | null>(() => cached ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path) && !cached);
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
    } else {
      setLoading(true);
    }
    setError(null);

    api<T>(path)
      .then((result) => {
        if (!alive) return;
        cache.set(path, result);
        setData(result);
        setLoading(false);
      })
      .catch((cause: Error) => {
        if (!alive) return;
        // Keep showing the last good response instead of replacing it with an
        // error screen while the backend is briefly busy.
        if (previous !== undefined) {
          setLoading(false);
          return;
        }
        setError(cause.message);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [path, nonce]);

  return { data, error, loading, reload };
}
