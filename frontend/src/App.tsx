import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  type ComponentType,
  type ReactNode,
} from "react";
import { MotionConfig } from "framer-motion";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { Sidebar } from "./components/Sidebar";
import { FocusStatusBar } from "./components/FocusStatusBar";
import { ExtensionNudge } from "./components/ExtensionNudge";
import { FeedbackPrompt } from "./components/Feedback";
import { CookieNotice } from "./components/CookieNotice";
import { CommandPalette } from "./components/CommandPalette";
import { ToastProvider } from "./components/Toast";
import { UpdateBanner } from "./components/UpdateBanner";
import { NetworkStatus } from "./components/NetworkStatus";
import { PageSkeleton } from "./components/States";
import { ensureExtensionPaired } from "./extension";
import { flushPendingFocus } from "./focusSession";
import { clearApiCache } from "./hooks";
import { localTodayIso } from "./utils";

/**
 * Route-level code splitting.
 *
 * The public landing page and the signed-out legal pages share nothing with
 * the dashboard, so they should not pay for Recharts and every app screen.
 * A tab that stayed open across a deploy can also ask for an asset hash that
 * no longer exists; that case gets one automatic reload (once per session)
 * and then an honest error state instead of a blank screen.
 */
const CHUNK_RETRY_KEY = "liveit.chunk-retry";

function chunkFailedOnce(): boolean {
  try {
    if (sessionStorage.getItem(CHUNK_RETRY_KEY)) return false;
    sessionStorage.setItem(CHUNK_RETRY_KEY, "1");
    return true;
  } catch {
    // Storage blocked (private mode): never risk a reload loop.
    return false;
  }
}

function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    try {
      const page = await load();
      // A fresh chunk means the tab is current again; allow one more
      // automatic reload if a future deploy goes stale mid-session.
      try {
        sessionStorage.removeItem(CHUNK_RETRY_KEY);
      } catch {
        // Storage blocked — the flag simply stays set.
      }
      return page;
    } catch {
      if (chunkFailedOnce()) {
        window.location.reload();
        return { default: () => null };
      }
      return { default: ChunkFailed };
    }
  });
}

function ChunkFailed() {
  return (
    <div className="auth-splash" role="alert">
      <span className="brand-mark">
        <span className="brand-pulse" />
      </span>
      <p>This page couldn&apos;t load.</p>
      <button
        type="button"
        className="btn"
        onClick={() => window.location.reload()}
      >
        Refresh
      </button>
    </div>
  );
}

function RouteSplash() {
  return (
    <div className="auth-splash">
      <span className="brand-mark">
        <span className="brand-pulse" />
      </span>
      <p>Loading…</p>
    </div>
  );
}

const LandingPage = lazyPage(() =>
  import("./pages/Landing").then((m) => ({ default: m.LandingPage })),
);
const AboutPage = lazyPage(() =>
  import("./pages/About").then((m) => ({ default: m.AboutPage })),
);
const HomePage = lazyPage(() =>
  import("./pages/Home").then((m) => ({ default: m.HomePage })),
);
const ExtensionPage = lazyPage(() =>
  import("./pages/Extension").then((m) => ({ default: m.ExtensionPage })),
);
const InsightsPage = lazyPage(() =>
  import("./pages/Insights").then((m) => ({ default: m.InsightsPage })),
);
const DayPage = lazyPage(() =>
  import("./pages/Day").then((m) => ({ default: m.DayPage })),
);
const ActivityPage = lazyPage(() =>
  import("./pages/Activity").then((m) => ({ default: m.ActivityPage })),
);
const AppDetailPage = lazyPage(() =>
  import("./pages/AppDetail").then((m) => ({ default: m.AppDetailPage })),
);
const BrowserPage = lazyPage(() =>
  import("./pages/Browser").then((m) => ({ default: m.BrowserPage })),
);
const BrowserSitesPage = lazyPage(() =>
  import("./pages/Browser").then((m) => ({ default: m.BrowserSitesPage })),
);
const BrowserSitePage = lazyPage(() =>
  import("./pages/Browser").then((m) => ({ default: m.BrowserSitePage })),
);
const FocusPage = lazyPage(() =>
  import("./pages/Focus").then((m) => ({ default: m.FocusPage })),
);
const SettingsPage = lazyPage(() =>
  import("./pages/Settings").then((m) => ({ default: m.SettingsPage })),
);
const SetupPage = lazyPage(() =>
  import("./pages/Setup").then((m) => ({ default: m.SetupPage })),
);
const PrivacyPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.TermsPage })),
);
const CookiePolicyPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.CookiePolicyPage })),
);
const DataDeletionPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.DataDeletionPage })),
);
const AccessibilityPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.AccessibilityPage })),
);
const ContactPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.ContactPage })),
);
const ComplaintsPage = lazyPage(() =>
  import("./pages/Legal").then((m) => ({ default: m.ComplaintsPage })),
);

function AuthSplash() {
  return (
    <div className="auth-splash">
      <span className="brand-mark">
        <span className="brand-pulse" />
      </span>
      <p>Opening your workspace…</p>
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { user, loading, error, refresh } = useAuth();
  if (loading) return <AuthSplash />;
  if (error && !user) {
    return (
      <div className="auth-splash">
        <p>{error}</p>
        <button type="button" className="btn" onClick={() => void refresh()}>
          Try again
        </button>
      </div>
    );
  }
  if (!user) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function ScrollToTop() {
  const location = useLocation();

  useLayoutEffect(() => {
    // `html { scroll-behavior: smooth }` is for landing anchors. On a route
    // change it would animate the new page from the old offset to the top,
    // which reads as a jump/glitch. Force an instant reset before paint.
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, 0);
    root.style.scrollBehavior = previous;
  }, [location.pathname]);

  return null;
}

function Shell() {
  const { user } = useAuth();

  // Pair this browser automatically when the extension is present. The user
  // should never have to copy a device token by hand.
  useEffect(() => {
    if (!user?.email) return;
    const account = user.email;
    let alive = true;
    let repaired = false;

    const pair = (force = false) =>
      ensureExtensionPaired(account, force).then((result) => {
        if (alive && result === "paired") {
          window.postMessage({ type: "liveit-sync-now" }, "*");
        }
        return result;
      });

    void pair();

    // The extension was installed or enabled after this tab loaded, and a
    // content-script bridge appeared without a page reload. Pair right away
    // instead of waiting for the person to refresh.
    const onReady = () => {
      if (alive) void pair();
    };
    window.addEventListener("liveit-extension-ready", onReady);

    // A revoked, rotated or device-mismatched token makes every sync fail
    // with 401/403. Re-pair this browser once, automatically, instead of
    // leaving the user with "Sync didn't finish" forever.
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.data?.type !== "liveit-sync-done") return;
      const reason = String(event.data?.reason || "");
      if (
        reason !== "auth-expired" &&
        reason !== "backend 401" &&
        reason !== "backend 403" &&
        reason !== "device-mismatch"
      ) {
        return;
      }
      if (repaired) return;
      repaired = true;
      void pair(true);
    };

    window.addEventListener("message", onMessage);
    return () => {
      alive = false;
      window.removeEventListener("liveit-extension-ready", onReady);
      window.removeEventListener("message", onMessage);
    };
  }, [user?.email]);

  // A focus block ends on wall-clock time, wherever the user happens to
  // be in the app. The Focus page logs its own completions, but a block
  // that finishes while another page is open (or after the tab was
  // closed and reopened) would otherwise never reach focus history.
  useEffect(() => {
    void flushPendingFocus();
    const timer = window.setInterval(() => void flushPendingFocus(), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  // Roll "today" over at local midnight without a manual refresh: bumping
  // every useApi hook refetches with the new X-Liveit-Date header, so Home,
  // Today, budgets and reports never stay stuck on yesterday's day.
  useEffect(() => {
    let day = localTodayIso();
    const check = () => {
      const current = localTodayIso();
      if (current !== day) {
        day = current;
        clearApiCache();
      }
    };
    const timer = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  return (
    <div className="shell">
      <Sidebar />
      <div className="content">
        <div className="content-inner">
          <FocusStatusBar />
          <ExtensionNudge />
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
      <CommandPalette />
      <FeedbackPrompt />
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <ScrollToTop />
            <NetworkStatus />
            <Suspense fallback={<RouteSplash />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route
                  path="/sites"
                  element={<Navigate to="/app/browser/all-sites" replace />}
                />
                <Route
                  path="/browser/all-sites"
                  element={<Navigate to="/app/browser/all-sites" replace />}
                />
                <Route
                  path="/browser/all_site"
                  element={<Navigate to="/app/browser/all-sites" replace />}
                />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/cookies" element={<CookiePolicyPage />} />
                <Route path="/data-deletion" element={<DataDeletionPage />} />
                <Route path="/accessibility" element={<AccessibilityPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/complaints" element={<ComplaintsPage />} />
                <Route
                  path="/app"
                  element={
                    <Protected>
                      <Shell />
                    </Protected>
                  }
                >
                  <Route index element={<HomePage />} />
                  <Route path="extension" element={<ExtensionPage />} />
                  <Route path="insights" element={<InsightsPage />} />
                  <Route path="day" element={<DayPage />} />
                  <Route path="activity" element={<ActivityPage />} />
                  <Route path="activity/:package" element={<AppDetailPage />} />
                  <Route path="setup" element={<SetupPage />} />
                  <Route path="browser" element={<BrowserPage />} />
                  <Route path="browser/all-sites" element={<BrowserSitesPage />} />
                  <Route
                    path="browser/all_site"
                    element={<Navigate to="/app/browser/all-sites" replace />}
                  />
                  <Route
                    path="browser/sites"
                    element={<Navigate to="/app/browser/all-sites" replace />}
                  />
                  <Route path="browser/:domain" element={<BrowserSitePage />} />
                  <Route path="focus" element={<FocusPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/app" replace />} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
            <UpdateBanner />
            <CookieNotice />
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </MotionConfig>
  );
}
