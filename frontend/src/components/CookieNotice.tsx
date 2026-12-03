import { useState } from "react";
import { Link, useLocation } from "react-router-dom";

const STORAGE_KEY = "liveit.cookies.ack";

export function CookieNotice() {
  const location = useLocation();
  const [visible, setVisible] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) !== "1";
    } catch {
      return true;
    }
  });

  if (!visible || location.pathname === "/cookies") return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* preference will not persist if storage is unavailable */
    }
  };

  return (
    <aside className="cookie-notice" role="region" aria-label="Cookie notice">
      <div className="cookie-notice-copy">
        <strong>Cookies, kept minimal.</strong>
        <p>
          Liveit uses two essential cookies — one to keep you signed in and one
          short-lived state cookie for Google sign-in — plus a few local
          preferences for your view. No analytics, advertising or cross-site
          tracking.{" "}
          <Link to="/cookies">Cookie policy</Link>
          <span aria-hidden="true"> · </span>
          <Link to="/privacy">Privacy</Link>
        </p>
      </div>
      <button type="button" className="btn cookie-notice-btn" onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}
