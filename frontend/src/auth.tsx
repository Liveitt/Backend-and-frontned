import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { unpairExtension } from "./extension";
import { API_BASE } from "./api";
import {
  apiCacheUser,
  clearApiCache,
  setApiCacheUser,
} from "./hooks";

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  picture: string | null;
}

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  refresh: async () => undefined,
  logout: async () => undefined,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE}/api/auth/me`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (response.ok) {
        const payload = (await response.json()) as { user: AuthUser | null };
        const nextId = payload.user?.id ?? null;
        const previous = apiCacheUser();
        if (nextId === null || (previous && previous !== String(nextId))) {
          // Never let one account see the previous account's cached pages on
          // a shared browser. On a first load with no marker, keep the cache
          // so the dashboard can still paint instantly.
          clearApiCache();
        }
        setApiCacheUser(nextId);
        setUser(payload.user ?? null);
      } else if (response.status === 401 || response.status === 403) {
        clearApiCache();
        setApiCacheUser(null);
        setUser(null);
      }
      // A 5xx or a network blip must not sign the user out of the open tab;
      // keep the last known user and let the next request retry.
    } catch {
      // Keep the current user on a transient network failure.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const drop = () => {
      unpairExtension();
      clearApiCache();
      setApiCacheUser(null);
      setUser(null);
    };
    window.addEventListener("liveit:unauthorized", drop);
    return () => window.removeEventListener("liveit:unauthorized", drop);
  }, [refresh]);

  const logout = useCallback(async () => {
    const response = await fetch(`${API_BASE}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
    });
    if (!response.ok && response.status !== 401) {
      let detail = "Could not sign out";
      try {
        const body = (await response.json()) as { detail?: unknown };
        if (body?.detail) detail = String(body.detail);
      } catch {
        /* keep the fallback message */
      }
      throw new Error(detail);
    }
    unpairExtension();
    clearApiCache();
    setApiCacheUser(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, refresh, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
