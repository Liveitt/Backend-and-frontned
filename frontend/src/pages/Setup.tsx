import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ApiError, api } from "../api";
import {
  ArrowRight,
  BarChart3,
  Download,
  ExternalLink,
  Globe2,
  Info,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import {
  CHROME_STORE_URL,
  FIREFOX_ADDON_URL,
  postExtensionMessage,
  useExtensionStatus,
  useExtensionSync,
} from "../extension";
import { clientPlatform } from "../utils";
import type { SetupStatus } from "../types";

export function SetupBanner({
  title,
  body,
  actionLabel = "Set up tracking",
  to = "/app/setup",
  comingSoon = false,
}: {
  title: string;
  body: string;
  actionLabel?: string;
  to?: string;
  comingSoon?: boolean;
}) {
  return (
    <section className="setup-banner">
      <span className="setup-banner-icon">
        <Smartphone size={18} />
      </span>
      <div className="setup-banner-copy">
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
      {comingSoon ? (
        <span className="btn btn-coming-soon" aria-disabled="true">
          Coming soon
        </span>
      ) : (
        <Link to={to} className="btn">
          {actionLabel}
          <ArrowRight size={14} />
        </Link>
      )}
    </section>
  );
}

export function WaitingHero({
  icon,
  eyebrow,
  title,
  body,
  points,
  hint = "Once the first sync lands, this page fills itself.",
  actionLabel = "Set up tracking",
  to = "/app/setup",
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  body: string;
  points: string[];
  hint?: string;
  actionLabel?: string;
  to?: string;
}) {
  return (
    <section className="card setup-prompt waiting-hero">
      <span className="setup-icon">{icon}</span>
      <div className="setup-copy">
        <span className="eyebrow">{eyebrow}</span>
        <h2>{title}</h2>
        <p>{body}</p>
        <ul className="waiting-points">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="setup-actions">
          <Link to={to} className="btn btn-primary">
            {actionLabel}
            <ArrowRight size={14} />
          </Link>
          <span className="field-hint">{hint}</span>
        </div>
      </div>
    </section>
  );
}

export function SetupPage() {
  const navigate = useNavigate();
  const platform = useMemo(clientPlatform, []);
  const isChrome = platform.isChromium && !platform.isEdge;
  const isEdge = platform.isEdge;
  const [browserChecking, setBrowserChecking] = useState(false);
  const [browserMessage, setBrowserMessage] = useState<string | null>(null);
  const [sourceStatus, setSourceStatus] = useState<SetupStatus | null>(null);
  const extension = useExtensionStatus();
  const extensionInstalled = extension.status === "installed";

  const refreshStatus = async () => {
    try {
      // api() sends the client's calendar day (X-Liveit-Date), which the
      // backend uses to decide what "today" is near midnight.
      setSourceStatus(await api<SetupStatus>("/setup/status"));
    } catch {
      /* backend unreachable: badges stay hidden */
    }
  };

  useEffect(() => {
    refreshStatus();
  }, []);

  // A sync started from this page (or by the extension) should refresh the
  // connection badges immediately instead of waiting for a manual check.
  useExtensionSync(() => {
    void refreshStatus();
  });

  const checkBrowser = async () => {
    setBrowserChecking(true);
    setBrowserMessage(null);
    try {
      const data = await api<{ has_data: boolean }>("/browser?days=1");
      if (data.has_data) {
        navigate("/app/browser");
        return;
      }
      setBrowserMessage(
        "No browser records for today yet. Browse a little, then check again.",
      );
    } catch (error) {
      setBrowserMessage(
        error instanceof ApiError && error.status === 401
          ? "Your session expired. Sign in."
          : error instanceof ApiError && error.status === 0
            ? "Could not connect. Check your internet connection and try again."
            : "Could not read the browser data.",
      );
    } finally {
      setBrowserChecking(false);
      refreshStatus();
    }
  };

  const browserBadge = sourceStatus ? (
    <span
      className={`badge ${sourceStatus.browser.connected ? "badge-live" : ""}`}
    >
      {sourceStatus.browser.connected
        ? `Connected · ${sourceStatus.browser.days}d`
        : extensionInstalled
          ? "Installed · waiting for sync"
          : "Not connected"}
    </span>
  ) : null;

  const contextBanner = (
    <section className="setup-banner">
      <span className="setup-banner-icon">
        <Globe2 size={18} />
      </span>
      <div className="setup-banner-copy">
        <strong>
          {platform.isMobile
            ? "Open Liveit on a laptop to install the extension"
            : "You're on desktop — start with the browser"}
        </strong>
        <p>
          {platform.isMobile
            ? "The Android app is not available yet. Use the browser extension on a laptop for site-level time; the Android app is coming later."
            : "The browser extension is the fastest first data. The Android app is coming later and will join the same dashboard."}
        </p>
      </div>
      <span className="setup-banner-chip">
        {platform.isFirefox
          ? "Firefox"
          : platform.isChromium
            ? "Chrome / Edge"
            : platform.isMobile
              ? "Mobile"
              : "Desktop"}
      </span>
    </section>
  );

  return (
    <motion.main className="page">
      <PageHeader
        eyebrow="Permissions"
        title="Set up tracking"
        subtitle="Liveit starts empty. The browser extension connects today — the Android app is coming soon."
        actions={
          <Link to="/app" className="btn">
            Back to dashboard
          </Link>
        }
      />

      <div className="home-stack">
        {contextBanner}
        <SetupBanner
          title="Android app is coming soon"
          body="There is no Android app in this release. Liveit currently tracks browser time; the Android app will join the same dashboard later."
          comingSoon
        />

        <section className="card setup-steps-card setup-source-card">
          <div className="card-head setup-source-head">
            <div className="setup-source-title">
              <span className="setup-source-icon">
                <Globe2 size={18} />
              </span>
              <div>
                <h2 className="card-title">On your laptop browser</h2>
                <p className="card-sub">
                  The extension counts the active tab by domain and syncs it
                  here.
                </p>
              </div>
            </div>
            {browserBadge}
          </div>

          {extensionInstalled ? (
            <div className="setup-download-panel">
              <div className="setup-download-copy">
                <span className="setup-download-eyebrow">Installed</span>
                <strong>Extension connected</strong>
                <p>
                  Your browser records will appear here shortly. The first sync
                  runs automatically — keep browsing for a moment.
                </p>
              </div>
              <div className="setup-download-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    postExtensionMessage({ type: "liveit-sync-now" })
                  }
                >
                  <RefreshCw size={14} />
                  Sync now
                </button>
                <Link to="/app/browser" className="btn">
                  Open browser
                </Link>
              </div>
            </div>
          ) : (
            <div className="setup-download-panel">
              <div className="setup-download-copy">
                <span className="setup-download-eyebrow">
                  {platform.isFirefox
                    ? "Recommended for Firefox"
                    : isChrome
                      ? "Recommended for Chrome"
                      : isEdge
                        ? "Recommended for Edge"
                        : "Chrome, Edge or Firefox"}
                </span>
                <strong>
                  {platform.isMobile
                    ? "Desktop browser extension"
                    : platform.isFirefox
                      ? "Firefox add-on"
                      : isChrome
                        ? "Chrome extension"
                        : isEdge
                          ? "Edge build"
                          : "Open in Chrome, Edge or Firefox"}
                </strong>
                <p>
                  {platform.isFirefox
                    ? "Install it from Mozilla Add-ons — one click, stays installed, updates itself. Hostnames only — never page content or full URLs."
                    : isChrome
                      ? "Install it from the Chrome Web Store — one click, stays installed, updates itself. Hostnames only — never page content or full URLs."
                      : isEdge
                        ? "Unzip it, load it once, and leave it running. Hostnames only — never page content or full URLs."
                        : "The Liveit extension runs in Chrome, Edge and Firefox on desktop. Open Liveit in one of those browsers to install it."}
                </p>
              </div>
              <div className="setup-download-actions">
                {platform.isMobile ? (
                  <span className="field-hint">
                    Open liveit.site on a laptop to install the extension.
                  </span>
                ) : platform.isFirefox || isChrome ? (
                  <>
                    <a
                      className="btn btn-primary"
                      href={
                        platform.isFirefox ? FIREFOX_ADDON_URL : CHROME_STORE_URL
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} />
                      {platform.isFirefox ? "Add to Firefox" : "Add to Chrome"}
                    </a>
                    <a
                      className="btn"
                      href={
                        platform.isFirefox ? CHROME_STORE_URL : FIREFOX_ADDON_URL
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} />
                      {platform.isFirefox
                        ? "Chrome Web Store"
                        : "Firefox Add-ons"}
                    </a>
                  </>
                ) : isEdge ? (
                  <>
                    <a
                      className="btn btn-primary"
                      href="/liveit-browser-extension.zip"
                      download
                    >
                      <Download size={14} />
                      Download for Edge
                    </a>
                    <a
                      className="btn"
                      href={FIREFOX_ADDON_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} />
                      Firefox Add-ons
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
                      <ExternalLink size={14} />
                      Chrome Web Store
                    </a>
                    <a
                      className="btn"
                      href={FIREFOX_ADDON_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink size={14} />
                      Firefox Add-ons
                    </a>
                  </>
                )}
              </div>
            </div>
          )}

          <ol className="setup-steps setup-steps-rich">
            <li className="setup-step">
              <span className="setup-index">01</span>
              <div className="setup-step-copy">
                <strong>
                  {platform.isMobile
                    ? "Open on a laptop"
                    : platform.isFirefox
                      ? "Add it to Firefox"
                      : isChrome
                        ? "Add it to Chrome"
                        : isEdge
                          ? "Download and load it"
                          : "Open in Chrome, Edge or Firefox"}
                </strong>
                {platform.isMobile ? (
                  <p>
                    Phone browsers cannot install the extension. Open
                    liveit.site on your laptop, install the extension there, and
                    the dashboard will fill automatically.
                  </p>
                ) : platform.isFirefox ? (
                  <p>
                    Choose <em>Add to Firefox</em> above, approve the
                    permissions, then pin the add-on. Firefox keeps it installed
                    and updates it automatically.
                  </p>
                ) : isChrome ? (
                  <p>
                    Choose <em>Add to Chrome</em> above, approve the
                    permissions, then pin the extension. Chrome keeps it
                    installed and updates it automatically.
                  </p>
                ) : isEdge ? (
                  <p>
                    Unzip the download, open <code>edge://extensions</code>,
                    turn on Developer mode, choose <em>Load unpacked</em> and
                    select the unzipped folder.
                  </p>
                ) : (
                  <p>
                    This browser cannot run Chrome or Firefox extensions. Open
                    liveit.site in Chrome, Edge or Firefox on desktop to install
                    the extension.
                  </p>
                )}
              </div>
            </li>
            <li className="setup-step">
              <span className="setup-index">02</span>
              <div className="setup-step-copy">
                <strong>Pairs automatically</strong>
                <p>
                  The extension comes pointed at hosted Liveit and pairs while
                  you're signed in. Open the extension options to confirm it
                  says Connected, or press Sync now there.
                </p>
              </div>
            </li>
            <li className="setup-step">
              <span className="setup-index">03</span>
              <div className="setup-step-copy">
                <strong>Browse normally</strong>
                <p>
                  It records minutes and visits per site, pauses when you step
                  away, and syncs every minute.
                </p>
              </div>
            </li>
          </ol>

          {!platform.isMobile && (platform.isFirefox || isChrome) && (
            <div className="setup-callout">
              <Info size={14} />
              <p>
                {platform.isFirefox
                  ? "Firefox installs Liveit from Mozilla Add-ons, so it stays installed and updates itself — no need to reload it on restart."
                  : "Chrome installs Liveit from the Chrome Web Store, so it stays installed and updates itself — no need to reload it on restart."}
              </p>
            </div>
          )}

          <div className="setup-check-row setup-check-bar">
            <div className="setup-check-copy">
              <span
                className={`setup-status-dot${
                  sourceStatus?.browser.connected ? " on" : ""
                }`}
              />
              <div>
                <strong>
                  {sourceStatus?.browser.connected
                    ? "Browser data is arriving"
                    : "Waiting for the first browser sync"}
                </strong>
                <span>Browse a little first, then check again.</span>
              </div>
            </div>
            <button
              type="button"
              className="btn"
              onClick={checkBrowser}
              disabled={browserChecking}
            >
              <RefreshCw size={14} />
              {browserChecking ? "Checking…" : "Check for browser data"}
            </button>
          </div>
          {browserMessage && (
            <p className="landing-alert setup-message" role="status">
              {browserMessage}
            </p>
          )}
        </section>

        <div className="setup-notes">
          <section className="card setup-note">
            <span className="setup-note-icon">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2>What is left out</h2>
              <p>
                No camera or microphone access, no screen content, no URLs.
                Camera, voice recorder, calls, contacts and Settings are excluded
                from the record entirely.
              </p>
            </div>
          </section>
          <section className="card setup-note">
            <span className="setup-note-icon">
              <BarChart3 size={18} />
            </span>
            <div>
              <h2>Hostnames only</h2>
              <p>
                The extension records the domain and active time, never full
                URLs, paths, queries or page content. Per-site analysis arrives
                only after you choose to install it.
              </p>
            </div>
          </section>
        </div>
      </div>
    </motion.main>
  );
}
