import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

/**
 * GitHub Actions deploys a new build while tabs can stay open for days.
 * Poll the public health endpoint and offer a refresh when the build changes.
 */
const EMBEDDED_BUILD =
  (import.meta.env.VITE_BUILD_SHA as string | undefined) || null;

export function UpdateBanner() {
  const [available, setAvailable] = useState(false);
  // The build this JavaScript bundle was created from. Comparing it with the
  // server build catches tabs opened from an old cached bundle too.
  const loadedBuild = useRef<string | null>(EMBEDDED_BUILD);

  useEffect(() => {
    let alive = true;
    const check = async (reloadIfChanged = false) => {
      try {
        const response = await fetch("/api/health", {
          cache: "no-store",
          credentials: "include",
        });
        if (!response.ok) return;
        const body = (await response.json()) as { build?: unknown };
        const build = typeof body.build === "string" ? body.build : null;
        if (!build) return;
        if (!loadedBuild.current) {
          loadedBuild.current = build;
          return;
        }
        if (build !== loadedBuild.current && alive) {
          // Never interrupt an active focus session. Otherwise, returning to
          // an old tab is the safest moment to swap in the new bundle.
          const focusActive =
            document.documentElement.dataset.liveitFocusActive === "1";
          if (reloadIfChanged && !focusActive) {
            window.location.reload();
            return;
          }
          setAvailable(true);
        }
      } catch {
        /* the server may be restarting; try again on the next poll */
      }
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") void check(true);
    };

    void check();
    const timer = window.setInterval(() => void check(), 45_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!available) return null;

  return (
    <div className="update-banner" role="status">
      <span>A new version of Liveit is live.</span>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => window.location.reload()}
      >
        <RefreshCw size={13} /> Refresh
      </button>
    </div>
  );
}
