import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { unpairExtension } from "./extension";
import {
  clearPausedFocus,
  clearPendingFocus,
  readPausedFocus,
  readPendingFocus,
} from "./focusSession";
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
  clearSession: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  error: null,
  refresh: async () => undefined,
  logout: async () => undefined,
  clearSession: async () => undefined,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  const refreshSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    // Keep Protected on the loading splash while retrying after an initial
    // failure instead of briefly showing (loading=false, error=null, user=null)
    // and redirecting away to "/".
    if (!userRef.current) setLoading(true);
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
        if (seq !== refreshSeq.current) return;
        if (response.ok) {
          const payload = (await response.json()) as { user: AuthUser | null };
          if (seq !== refreshSeq.current) return;
          const nextId = payload.user?.id ?? null;
          const previous = apiCacheUser();
          if (nextId === null) {
            // The session is gone (expired or signed out elsewhere): stop the
            // extension from continuing to sync under the old account.
            void unpairExtension();
          }
          // Focus timer state on disk is owner-scoped now. Drop records that
          // belong to another account (or legacy records with no owner), while
          // keeping the same account's completed/paused block across a reload.
          // While signed out, owner-tagged records stay dormant: Shell only
          // flushes them after a login, which verifies the owner above.
          const pending = readPendingFocus();
          if (
            pending &&
            (!pending.ownerId ||
              (nextId !== null && pending.ownerId !== nextId))
          ) {
            clearPendingFocus();
          }
          const paused = readPausedFocus();
          if (
            paused &&
            (!paused.ownerId || (nextId !== null && paused.ownerId !== nextId))
          ) {
            clearPausedFocus();
          }
          if (nextId === null || (previous && previous !== nextId)) {
            // Never let one account see the previous account's in-memory
            // pages on a shared browser.
            clearApiCache();
          }
          setApiCacheUser(nextId);
          setUser(payload.user ?? null);
          setLoading(false);
          return;
        }
        if (response.status === 401 || response.status === 403) {
          void unpairExtension();
          // Keep owner-tagged focus records for the next sign-in (the owner
          // check above clears them if a different account signs in), but
          // discard legacy unowned ones that cannot be attributed safely.
          if (!readPendingFocus()?.ownerId) clearPendingFocus();
          if (!readPausedFocus()?.ownerId) clearPausedFocus();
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
      if (seq !== refreshSeq.current) return;
      if (attempt < 2) {
        await new Promise((resolve) =>
          setTimeout(resolve, 1200 * (attempt + 1)),
        );
        if (seq !== refreshSeq.current) return;
      }
    }
    // Keep the last known user; only surface the failure when we never had
    // one (otherwise the open tab would drop to the landing page).
    setError("Couldn't reach Liveit. Check your connection and try again.");
    setLoading(false);
  }, []);

  const clearSession = useCallback(async () => {
    refreshSeq.current += 1;
    const unpairing = unpairExtension();
    // Pending and paused focus blocks belong to the session that recorded
    // them. Leaving either behind could log into or cancel the focus lock
    // of whichever account signs in next on this browser.
    clearPendingFocus();
    clearPausedFocus();
    clearApiCache();
    setApiCacheUser(null);
    setUser(null);
    await unpairing;
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => {
      void clearSession();
    };
    window.addEventListener("liveit:unauthorized", onUnauthorized);
    return () => {
      refreshSeq.current += 1;
      window.removeEventListener("liveit:unauthorized", onUnauthorized);
    };
  }, [clearSession, refresh]);

  const logout = useCallback(async () => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } catch {
      throw new Error(
        "We couldn't reach Liveit. Check your connection and try again.",
      );
    }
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
    await clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{ user, loading, error, refresh, logout, clearSession }}
    >
      {children}
    </AuthContext.Provider>
  );
}
