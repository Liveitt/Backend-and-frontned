import { useEffect, useMemo, useState } from "react";
import { Globe2 } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { EXTENSION_SKIP_KEY, useExtensionStatus } from "../extension";
import { clientPlatform } from "../utils";

/**
 * A non-blocking install prompt. The old first-run flow redirected desktop
 * visitors away from the dashboard until they installed the extension, which
 * made the app feel broken for anyone who only wanted to look around first.
 * This strip lets them keep the dashboard and install later.
 */
export function ExtensionNudge() {
  const platform = useMemo(clientPlatform, []);
  const extension = useExtensionStatus();
  const location = useLocation();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(EXTENSION_SKIP_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(EXTENSION_SKIP_KEY) === "1");
    } catch {
      /* private mode */
    }
  }, [location.pathname]);

  useEffect(() => {
    const sync = () => {
      try {
        setDismissed(window.localStorage.getItem(EXTENSION_SKIP_KEY) === "1");
      } catch {
        /* private mode */
      }
    };
    window.addEventListener("storage", sync);
    window.addEventListener("liveit-extension-skip", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("liveit-extension-skip", sync);
    };
  }, []);

  if (!platform.isDesktop || extension.status !== "missing" || dismissed) {
    return null;
  }
  if (
    location.pathname === "/app/extension" ||
    location.pathname === "/app/focus"
  ) {
    return null;
  }

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(EXTENSION_SKIP_KEY, "1");
    } catch {
      /* private mode */
    }
  };

  return (
    <section className="extension-nudge" role="status">
      <span className="extension-nudge-icon">
        <Globe2 size={16} />
      </span>
      <div className="extension-nudge-copy">
        <strong>Browser tracking is off</strong>
        <p>
          Install the Liveit extension to record sites and block distractions
          during focus mode.
        </p>
      </div>
      <div className="extension-nudge-actions">
        <Link to="/app/extension" className="btn btn-primary">
          Install
        </Link>
        <button type="button" className="btn" onClick={dismiss}>
          Not now
        </button>
      </div>
    </section>
  );
}
