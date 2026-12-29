import { useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe2,
  Puzzle,
  RefreshCw,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { Segmented } from "../components/Segmented";
import { AnalysisBlock } from "../components/AnalysisBlock";
import { PageSkeleton, ErrorState } from "../components/States";
import { useApi } from "../hooks";
import { useAuth } from "../auth";
import {
  CHROME_STORE_URL,
  FIREFOX_ADDON_URL,
  ensureExtensionPaired,
  isSameOriginWindowMessage,
  postExtensionMessage,
  useExtensionStatus,
  useExtensionSync,
} from "../extension";
import { clientPlatform, formatMinutes, formatNumber, shortDate } from "../utils";
import type { BrowserReport } from "../types";

type LinkState = "checking" | "paired" | "error";

function BrowserSetup() {
  const platform = useMemo(clientPlatform, []);
  const isChrome = platform.isChromium && !platform.isEdge;
  const isEdge = platform.isEdge;
  const { user } = useAuth();
  const extension = useExtensionStatus();
  const [link, setLink] = useState<LinkState>("checking");
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const repairing = useRef(false);
  const connecting = useRef(false);
  const mounted = useRef(true);
  const retryTimer = useRef<number | null>(null);
  const noteTimer = useRef<number | null>(null);
  const syncTimer = useRef<number | null>(null);
  const requestSync = () =>
    postExtensionMessage({ type: "liveit-sync-now" });

  const clearSyncTimer = () => {
    if (syncTimer.current === null) return;
    window.clearTimeout(syncTimer.current);
    syncTimer.current = null;
  };
  const armSyncTimer = () => {
    clearSyncTimer();
    syncTimer.current = window.setTimeout(() => {
      syncTimer.current = null;
      if (mounted.current) setSyncing(false);
    }, 8_000);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearSyncTimer();
    };
  }, []);

  // A successful sync is not proof that today's rows exist: the extension may
  // only have yesterday's aggregate, or the request can land just before the
  // website is counted. Never leave "loading your records…" on screen forever.
  const startNoteTimer = () => {
    if (noteTimer.current !== null) window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => {
      noteTimer.current = null;
      setSyncNote(
        "Sync finished, but no sites are recorded for today yet. Open a website in another tab for a few seconds, then press Sync now.",
      );
    }, 6_000);
  };
  const clearNoteTimer = () => {
    if (noteTimer.current === null) return;
    window.clearTimeout(noteTimer.current);
    noteTimer.current = null;
  };
  const retryLater = (delayMs: number) => {
    if (retryTimer.current !== null) return;
    retryTimer.current = window.setTimeout(() => {
      retryTimer.current = null;
      requestSync();
    }, delayMs);
  };

  useEffect(() => {
    if (extension.status !== "installed" || !user?.email) return;
    let alive = true;
    setLink("checking");
    void ensureExtensionPaired(user.email).then((result) => {
      if (!alive) return;
      setLink(result === "paired" ? "paired" : "error");
      if (result === "paired") {
        postExtensionMessage({ type: "liveit-sync-now" });
      }
    });
    return () => {
      alive = false;
    };
  }, [extension.status, user?.email]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isSameOriginWindowMessage(event)) return;
      if (event.data?.type !== "liveit-sync-done") return;
      // bridge.js posts { type, ok, reason } at the top level for sync-done.
      const value = event.data;
      const reason = String(value.reason || "");
      clearSyncTimer();
      setSyncing(false);
      if (value.ok) {
        setSyncNote("Sync complete — loading your records…");
        startNoteTimer();
        return;
      }
      clearNoteTimer();
      if (reason === "empty") {
        setSyncNote(
          "No sites yet. Open any website in another tab for a few seconds, then press Sync now.",
        );
      } else if (reason === "missing-token") {
        setSyncNote(
          "This browser isn't connected yet. Use “Reconnect” below.",
        );
      } else if (
        reason === "auth-expired" ||
        reason === "backend 401" ||
        reason === "backend 403" ||
        reason === "device-mismatch"
      ) {
        setSyncNote("This browser's connection expired. Reconnecting…");
        if (!repairing.current && user?.email) {
          repairing.current = true;
          void ensureExtensionPaired(user.email, true)
            .then((result) => {
              if (result !== "paired") {
                setSyncNote(
                  "Could not reconnect. Click Reconnect below or reload this page.",
                );
                return;
              }
              requestSync();
            })
            .finally(() => {
              repairing.current = false;
            });
        }
      } else if (reason === "backend 422") {
        setSyncNote(
          "The server rejected this sync. Update the extension, then reload this page.",
        );
      } else if (reason === "backend 429") {
        setSyncNote("The server is cooling down. Retrying in 30 seconds…");
        retryLater(30_000);
      } else if (reason.startsWith("backend 5")) {
        setSyncNote("The server had a problem. Retrying in a moment…");
        if (value.detail) console.warn("Liveit sync failed:", value.detail);
        retryLater(15_000);
      } else if (reason === "extension-unavailable") {
        setSyncNote("Reload this page to reconnect the extension.");
      } else {
        setSyncNote("Sync didn't finish. Retrying in a moment…");
        retryLater(15_000);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (retryTimer.current !== null) {
        window.clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      if (noteTimer.current !== null) {
        window.clearTimeout(noteTimer.current);
        noteTimer.current = null;
      }
    };
  }, [user?.email]);

  const connect = async (force = false) => {
    if (connecting.current) return;
    connecting.current = true;
    setLink("checking");
    setSyncNote(force ? "Reconnecting this browser…" : null);
    let result: "paired" | "missing" | "error";
    try {
      result = await ensureExtensionPaired(user?.email ?? null, force);
    } finally {
      connecting.current = false;
    }
    if (!mounted.current) return;
    setLink(result === "paired" ? "paired" : "error");
    if (result === "paired") {
      setSyncNote("Connected. Loading your records…");
      setSyncing(true);
      startNoteTimer();
      requestSync();
      armSyncTimer();
    } else {
      clearSyncTimer();
      setSyncing(false);
      clearNoteTimer();
      setSyncNote(
        result === "missing"
          ? "The extension isn't responding. Reload this page and try again."
          : "Could not reconnect. Sign out and back in, then try again.",
      );
    }
  };

  if (extension.status === "checking") {
    return (
      <section className="setup-banner browser-setup-banner">
        <span className="setup-banner-icon">
          <RefreshCw size={18} />
        </span>
        <div className="setup-banner-copy">
          <strong>Checking this browser…</strong>
          <p>Looking for the Liveit extension and its first sync.</p>
        </div>
      </section>
    );
  }

  if (extension.status === "installed") {
    if (link === "checking") {
      return (
        <section className="setup-banner browser-setup-banner">
          <span className="setup-banner-icon">
            <RefreshCw size={18} />
          </span>
          <div className="setup-banner-copy">
            <strong>Connecting this browser…</strong>
            <p>Pairing the extension with your account and requesting a sync.</p>
          </div>
        </section>
      );
    }

    if (link === "error") {
      return (
        <section className="setup-banner browser-setup-banner">
          <span className="setup-banner-icon">
            <RefreshCw size={18} />
          </span>
          <div className="setup-banner-copy">
            <strong>Extension installed, not connected yet</strong>
            <p>
              The extension is present but has not paired with this account.
              Connect it once and your records will start syncing.
            </p>
            {syncNote && <p className="browser-sync-note">{syncNote}</p>}
          </div>
          <div className="setup-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void connect(true)}
            >
              <CheckCircle2 size={14} /> Connect this browser
            </button>
            <Link to="/app/extension" className="btn">
              Open extension page
            </Link>
          </div>
        </section>
      );
    }

    return (
      <section className="setup-banner browser-setup-banner">
        <span className="setup-banner-icon">
          <CheckCircle2 size={18} />
        </span>
        <div className="setup-banner-copy">
          <strong>Extension connected</strong>
          <p>
            Your records will appear here shortly. Open any website in another
            tab for a few seconds, then come back — this page syncs
            automatically.
          </p>
          {syncNote && <p className="browser-sync-note">{syncNote}</p>}
        </div>
        <div className="setup-actions">
          <button
            type="button"
            className={`btn btn-primary${syncing ? " is-spinning" : ""}`}
            onClick={() => {
              setSyncing(true);
              setSyncNote("Syncing…");
              startNoteTimer();
              requestSync();
              // The bridge always answers, but a reload in the middle can
              // eat the reply. Do not leave the button stuck on "Syncing…".
              armSyncTimer();
            }}
            disabled={syncing}
          >
            <RefreshCw size={14} /> {syncing ? "Syncing…" : "Sync now"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void connect(true)}
          >
            Reconnect
          </button>
          <Link to="/app/extension" className="btn">
            Check connection
          </Link>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="setup-banner browser-setup-banner">
        <span className="setup-banner-icon">
          <Globe2 size={18} />
        </span>
        <div className="setup-banner-copy">
          <strong>No browser records yet</strong>
          <p>
            {platform.isFirefox
              ? "Install the Liveit add-on from Mozilla Add-ons to fill this page. It records minutes and visits per site — hostnames only."
              : "Install the browser extension to fill this page. It records minutes and visits per site — hostnames only."}
          </p>
        </div>
        <div className="setup-actions">
          {platform.isMobile ? (
            <span className="field-hint">
              Open liveit.site on a laptop to install the extension.
            </span>
          ) : platform.isFirefox || isChrome ? (
            <>
              <a
                className="btn btn-primary"
                href={platform.isFirefox ? FIREFOX_ADDON_URL : CHROME_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} />{" "}
                {platform.isFirefox ? "Add to Firefox" : "Add to Chrome"}
              </a>
              <a
                className="btn"
                href={platform.isFirefox ? CHROME_STORE_URL : FIREFOX_ADDON_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} />{" "}
                {platform.isFirefox ? "Chrome Web Store" : "Firefox Add-ons"}
              </a>
            </>
          ) : isEdge ? (
            <>
              <a
                className="btn btn-primary"
                href="/liveit-browser-extension.zip"
                download
              >
                <Download size={14} /> Download for Edge
              </a>
              <a
                className="btn"
                href={FIREFOX_ADDON_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} /> Firefox Add-ons
              </a>
            </>
          ) : (
            <>
              <a
                className="btn btn-primary"
                href={CHROME_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} /> Chrome Web Store
              </a>
              <a
                className="btn"
                href={FIREFOX_ADDON_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} /> Firefox Add-ons
              </a>
            </>
          )}
        </div>
      </section>

      <details className="browser-setup-details">
        <summary>How to install the browser tracker</summary>
        <ol className="browser-steps">
          <li>
            <span>01</span>
            <div>
              <strong>Install the extension</strong>
              {platform.isFirefox ? (
                <p>
                  Open the Liveit page on Mozilla Add-ons, choose{" "}
                  <em>Add to Firefox</em> and approve the permissions. It stays
                  installed and updates itself.
                </p>
              ) : isChrome ? (
                <p>
                  Open the Liveit page on the Chrome Web Store, choose{" "}
                  <em>Add to Chrome</em> and approve the permissions. It stays
                  installed and updates itself.
                </p>
              ) : isEdge ? (
                <p>
                  Download the zip and unzip it. In Edge open{" "}
                  <code>edge://extensions</code>, turn on Developer mode,
                  choose <em>Load unpacked</em> and select the unzipped folder.
                </p>
              ) : (
                <p>
                  Liveit supports Chrome, Edge and Firefox on desktop. Open
                  Liveit in one of those browsers to install the extension.
                </p>
              )}
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>It connects automatically</strong>
              <p>
                Keep the Liveit dashboard open while signed in. The extension
                pairs with your account and starts syncing; there is no token
                to copy.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>Use the browser normally</strong>
              <p>
                The extension stores today’s totals and syncs every minute.
                Open a few sites, then come back here.
              </p>
            </div>
          </li>
        </ol>
        <div className="browser-limit">
          <Puzzle size={15} />
          <p>
            A browser extension can only see browser tabs. Native laptop apps
            require a desktop agent with operating-system permissions; the
            extension cannot see them.
          </p>
        </div>
      </details>
    </>
  );
}

export function BrowserPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("days") ?? "1";
  const days = ["1", "7", "30", "90"].includes(requested) ? requested : "1";
  const setDays = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("days", value);
    setParams(next, { replace: true });
  };
  const report = useApi<BrowserReport>(`/browser?days=${days}`);
  useExtensionSync(report.reload);

  if (report.error && !report.data) {
    return <ErrorState message={report.error} onRetry={report.reload} />;
  }
  if (!report.data) {
    return <PageSkeleton />;
  }

  const data = report.data;

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow={
          data.days === 1
            ? "Browser · today"
            : `Browser · last ${data.days} days`
        }
        title="Browser"
        subtitle="What the laptop’s browser tracked, by domain. Sites only — never full URLs, paths or page content."
        actions={
          <div className="page-actions-group">
            <Segmented
              options={[
                { value: "1", label: "1D" },
                { value: "7", label: "7D" },
                { value: "30", label: "30D" },
                { value: "90", label: "90D" },
              ]}
              value={days}
              onChange={setDays}
              layoutId="browser-range"
              label="Browser analysis range"
            />
            <Link
              to={`/app/browser/all-sites?days=${days}`}
              className="btn"
              title="Open the complete site table on this page"
            >
              All sites <ArrowRight size={14} />
            </Link>
          </div>
        }
      />

      {!data.has_data && <BrowserSetup />}

      {data.has_data && (
        <>
          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Browser analysis</h2>
                <p className="card-sub">
                  Active-tab time, opens, visits and the sites behind them.
                </p>
              </div>
              <span className="badge">
                {data.summary.apps} {data.summary.apps === 1 ? "site" : "sites"}
              </span>
            </div>
            <AnalysisBlock data={data} mode="sites" />
          </section>


        </>
      )}
    </motion.main>
  );
}

export function BrowserSitesPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("days") ?? "1";
  const days = ["1", "7", "30", "90"].includes(requested) ? requested : "1";
  const setDays = (value: string) => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("days", value);
        return next;
      },
      { replace: true },
    );
  };
  const report = useApi<BrowserReport>(`/browser?days=${days}`);
  useExtensionSync(report.reload);
  const navigate = useNavigate();

  if (report.error && !report.data) {
    return <ErrorState message={report.error} onRetry={report.reload} />;
  }
  if (!report.data) {
    return <PageSkeleton />;
  }

  const data = report.data;

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow={
          data.days === 1
            ? "Site explorer · today"
            : `Site explorer · last ${data.days} days`
        }
        title="Every site, in context"
        subtitle="Last used, period change, visit rhythm and streak. Tap a row for the deep site analysis."
        actions={
          <div className="page-actions-group">
            <Link to="/app/browser" className="btn">
              <ArrowLeft size={14} /> Back to browser
            </Link>
            <Segmented
              options={[
                { value: "1", label: "1D" },
                { value: "7", label: "7D" },
                { value: "30", label: "30D" },
                { value: "90", label: "90D" },
              ]}
              value={days}
              onChange={setDays}
              layoutId="sites-range"
              label="Site explorer range"
            />
          </div>
        }
      />

      {!data.has_data ? (
        <p className="empty-note">No browser records in this range yet.</p>
      ) : (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">All sites</h2>
              <p className="card-sub">
                Every domain the extension recorded in this period.
              </p>
            </div>
            <span className="badge">
              {data.domains.length}{" "}
              {data.domains.length === 1 ? "site" : "sites"}
            </span>
          </div>
          <div className="table-wrap">
            <table className="usage-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Time</th>
                  <th>Change</th>
                  <th>Visits</th>
                  <th>Avg day</th>
                  <th>Active days</th>
                  <th>Last used</th>
                </tr>
              </thead>
              <tbody>
                {data.domains.map((site) => {
                  const to = `/app/browser/${encodeURIComponent(
                    site.domain,
                  )}?days=${days}`;
                  return (
                    <tr
                      key={site.domain}
                      className="clickable"
                      onClick={() => navigate(to)}
                    >
                      <td>
                        <button
                          type="button"
                          className="app-cell"
                          onClick={(event) => {
                            event.stopPropagation();
                            navigate(to);
                          }}
                        >
                          <span>
                            <strong>{site.label}</strong>
                            <em>{site.category}</em>
                          </span>
                        </button>
                      </td>
                      <td data-label="Time">{formatMinutes(site.minutes)}</td>
                      <td data-label="Change">
                        {site.change_pct === null ? (
                          <span className="insight-delta new">new</span>
                        ) : (
                          <span
                            className={`insight-delta ${
                              site.change_pct > 0 ? "bad" : "good"
                            }`}
                          >
                            {site.change_pct > 0 ? "+" : ""}
                            {site.change_pct}%
                          </span>
                        )}
                      </td>
                      <td data-label="Visits">{formatNumber(site.opens)}</td>
                      <td data-label="Avg day">
                        {formatMinutes(site.avg_minutes)}
                      </td>
                      <td data-label="Active days">{site.active_days}</td>
                      <td data-label="Last used">
                        {site.last_used ? shortDate(site.last_used) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </motion.main>
  );
}

export function BrowserSitePage() {
  const params = useParams<{ domain?: string }>();
  const [search, setSearch] = useSearchParams();
  const requested = search.get("days") || "1";
  const days = ["1", "7", "30", "90"].includes(requested) ? requested : "1";
  const setDays = (value: string) => {
    setSearch(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("days", value);
        return next;
      },
      { replace: true },
    );
  };

  // React Router already URI-decodes route params once; decoding a second
  // time corrupts hostnames/segments containing literal `%XX` sequences.
  const domain = params.domain ?? "";

  const report = useApi<BrowserReport>(
    domain ? `/browser?days=${days}&domain=${encodeURIComponent(domain)}` : null,
  );
  useExtensionSync(report.reload);

  const back = (
    <Link to="/app/browser" className="back-link">
      <ArrowLeft size={14} />
      Browser
    </Link>
  );

  if (report.error && !report.data) {
    return <ErrorState message={report.error} onRetry={report.reload} />;
  }

  if (!report.data) {
    return <PageSkeleton />;
  }

  const data = report.data;
  const site = data.domains[0];

  return (
    <motion.main className="page">
      {back}
      <PageHeader
        eyebrow={
          data.days === 1 ? "Site · today" : `Site · last ${data.days} days`
        }
        title={site?.label || domain}
        subtitle="Every open, close and minute on this site — hostnames only, never page content."
        actions={
          <Segmented
            options={[
              { value: "1", label: "1D" },
              { value: "7", label: "7D" },
              { value: "30", label: "30D" },
              { value: "90", label: "90D" },
            ]}
            value={days}
            onChange={setDays}
            layoutId="browser-site-range"
            label="Site analysis range"
          />
        }
      />

      {!data.has_data ? (
        <p className="empty-note">
          No records for this site in the last {data.days} days.
        </p>
      ) : (
        <div className="home-stack">
          <AnalysisBlock data={data} mode="sites" />
        </div>
      )}
    </motion.main>
  );
}
