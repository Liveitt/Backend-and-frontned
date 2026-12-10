import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

const STORAGE_KEY = "liveit.cookies.ack";

export function CookieNotice() {
  const location = useLocation();
  const noticeRef = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) !== "1";
    } catch {
      return true;
    }
  });

  const shown = visible && location.pathname !== "/cookies";

  // The notice is fixed to the bottom edge. Publish its measured height so
  // the page can reserve that much space and the last card/footer is never
  // hidden behind it. Re-measure when the text wraps on resize.
  useEffect(() => {
    if (!shown) {
      document.body.classList.remove("cookie-open");
      document.documentElement.style.removeProperty("--cookie-notice-h");
      return;
    }
    document.body.classList.add("cookie-open");
    const element = noticeRef.current;
    const measure = () => {
      if (!element) return;
      document.documentElement.style.setProperty(
        "--cookie-notice-h",
        `${element.offsetHeight}px`,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    if (element && observer) observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener("resize", measure);
      document.body.classList.remove("cookie-open");
      document.documentElement.style.removeProperty("--cookie-notice-h");
    };
  }, [shown]);

  if (!shown) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* preference will not persist if storage is unavailable */
    }
  };

  return (
    <aside
      ref={noticeRef}
      className="cookie-notice"
      role="region"
      aria-label="Cookie notice"
    >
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
