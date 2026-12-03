import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";

/**
 * GitHub Actions deploys a new build while tabs can stay open for days.
 * Poll the public health endpoint and offer a refresh when the build changes.
 */
export function UpdateBanner() {
  const [available, setAvailable] = useState(false);
  const loadedBuild = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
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
        if (build !== loadedBuild.current && alive) setAvailable(true);
      } catch {
        /* the backend may be restarting; try again on the next poll */
      }
    };

    void check();
    const timer = window.setInterval(check, 120_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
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
