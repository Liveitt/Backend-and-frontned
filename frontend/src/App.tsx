import { useEffect } from "react";
import { AnimatePresence, MotionConfig } from "framer-motion";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { Sidebar } from "./components/Sidebar";
import { ToastProvider } from "./components/Toast";
import { HomePage } from "./pages/Home";
import { ActivityPage } from "./pages/Activity";
import { FocusPage } from "./pages/Focus";
import { CommunityPage } from "./pages/Community";
import { SettingsPage } from "./pages/Settings";

function Shell() {
  const location = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="shell">
      <Sidebar />
      <div className="content">
        <div className="content-inner">
          <AnimatePresence mode="wait" initial={false}>
            <Routes location={location} key={location.pathname}>
              <Route path="/" element={<HomePage />} />
              <Route path="/activity" element={<ActivityPage />} />
              <Route path="/focus" element={<FocusPage />} />
              <Route path="/community" element={<CommunityPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </ToastProvider>
    </MotionConfig>
  );
}
