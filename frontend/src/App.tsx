import { useEffect, useLayoutEffect, type ReactNode } from "react";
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
import { CookieNotice } from "./components/CookieNotice";
import { CommandPalette } from "./components/CommandPalette";
import { ToastProvider } from "./components/Toast";
import { UpdateBanner } from "./components/UpdateBanner";
import { NetworkStatus } from "./components/NetworkStatus";
import { ensureExtensionPaired } from "./extension";
import { LandingPage } from "./pages/Landing";
import { HomePage } from "./pages/Home";
import { ExtensionPage } from "./pages/Extension";
import { InsightsPage } from "./pages/Insights";
import { DayPage } from "./pages/Day";
import { ActivityPage } from "./pages/Activity";
import { AppDetailPage } from "./pages/AppDetail";
import {
  BrowserPage,
  BrowserSitesPage,
  BrowserSitePage,
} from "./pages/Browser";
import { FocusPage } from "./pages/Focus";
import { SettingsPage } from "./pages/Settings";
import { SetupPage } from "./pages/Setup";
import {
  AccessibilityPage,
  ContactPage,
  CookiePolicyPage,
  DataDeletionPage,
  PrivacyPage,
  TermsPage,
} from "./pages/Legal";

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
  const { user, loading } = useAuth();
  if (loading) return <AuthSplash />;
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
      window.removeEventListener("message", onMessage);
    };
  }, [user?.email]);

  return (
    <div className="shell">
      <Sidebar />
      <div className="content">
        <div className="content-inner">
          <FocusStatusBar />
          <ExtensionNudge />
          <Outlet />
        </div>
      </div>
      <CommandPalette />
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
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/cookies" element={<CookiePolicyPage />} />
              <Route path="/data-deletion" element={<DataDeletionPage />} />
              <Route path="/accessibility" element={<AccessibilityPage />} />
              <Route path="/contact" element={<ContactPage />} />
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
                <Route path="setup" element={<SetupPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/app" replace />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <UpdateBanner />
            <CookieNotice />
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </MotionConfig>
  );
}
