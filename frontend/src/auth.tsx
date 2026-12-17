import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { unpairExtension } from "./extension";
import { clearPendingFocus } from "./focusSession";
import { API_BASE } from "./api";
import {
  apiCacheUser,
  clearApiCache,
  setApiCacheUser,
} from "./hooks";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  picture: string | null;
}

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  error: null,
  refresh: async () => undefined,
  logout: async () => undefined,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(`${API_BASE}/api/auth/me`, {
          cache: "no-store",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Cache-Control": "no-cache",
          },
        });
        if (response.ok) {
          const payload = (await response.json()) as { user: AuthUser | null };
          const nextId = payload.user?.id ?? null;
          const previous = apiCacheUser();
          if (nextId === null || (previous && previous !== nextId)) {
            // Never let one account see the previous account's in-memory
            // pages on a shared browser. The cache is memory-only, so a
            // reload already starts empty; this covers an in-session switch.
            clearApiCache();
          }
          setApiCacheUser(nextId);
          setUser(payload.user ?? null);
          setLoading(false);
          return;
        }
        if (response.status === 401 || response.status === 403) {
          clearApiCache();
          setApiCacheUser(null);
          setUser(null);
          setLoading(false);
          return;
        }
        // A 5xx is transient: retry below instead of signing the user out.
      } catch {
        // Network blip: retry below.
      }
      if (attempt < 2) {
        await new Promise((resolve) =>
          setTimeout(resolve, 1200 * (attempt + 1)),
        );
      }
    }
    // Keep the last known user; only surface the failure when we never had
    // one (otherwise the open tab would drop to the landing page).
    setError("Couldn't reach Liveit. Check your connection and try again.");
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const drop = () => {
      unpairExtension();
      // A pending focus block belongs to the session that recorded it.
      // Leaving it behind could log it into whichever account signs in
      // next on this browser.
      clearPendingFocus();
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
    clearPendingFocus();
    clearApiCache();
    setApiCacheUser(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, error, refresh, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
