import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BarChart3,
  Download,
  Globe2,
  Info,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { useExtensionStatus, useExtensionSync } from "../extension";
import { clientPlatform } from "../utils";
import type { SetupStatus } from "../types";

function phoneSteps() {
  return [
    {
      title: "Install Liveit for Android",
      body: "The web dashboard can't read your phone on its own. The Android tracker does the recording and sends it here.",
    },
    {
      title: "Grant Usage access",
      body: "This lets Liveit read foreground app time and app opens. It is the permission that fills this dashboard.",
    },
    {
      title: "Grant Accessibility",
      body: "Counts touches and reel scrolls, and enforces focus mode by sending blocked apps home. Liveit never reads screen content or URLs.",
    },
    {
      title: "Connect this device and start",
      body: "In Settings → Device connection create a token named “Android phone”. Open the Android app, paste the token, then tap Start tracking. The app already points at Liveit; if you self-host, enter your server address first. The token binds to that phone and only writes to your own account.",
    },
  ];
}

export function SetupPrompt() {
  return (
    <section className="card setup-prompt">
      <span className="setup-icon">
        <Smartphone size={22} />
      </span>
      <div className="setup-copy">
        <span className="eyebrow">PERMISSION NEEDED</span>
        <h2>Liveit needs your phone&apos;s usage.</h2>
        <p>
          The dashboard can&apos;t see your phone by itself. The Android tracker
          records app time, opens, touches and reels — and blocks apps during
          focus mode — once you grant <strong>Usage access</strong> and{" "}
          <strong>Accessibility</strong>.
        </p>
        <div className="setup-actions">
          <Link to="/app/setup" className="btn btn-primary">
            Set up tracking
            <ArrowRight size={14} />
          </Link>
          <span className="field-hint">Takes a minute on the phone.</span>
        </div>
      </div>
    </section>
  );
}

export function SetupBanner({
  title,
  body,
  actionLabel = "Set up tracking",
  to = "/app/setup",
}: {
  title: string;
  body: string;
  actionLabel?: string;
  to?: string;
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
      <Link to={to} className="btn">
        {actionLabel}
        <ArrowRight size={14} />
      </Link>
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
  const steps = useMemo(
    () => phoneSteps(),
    [],
  );
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [browserChecking, setBrowserChecking] = useState(false);
  const [browserMessage, setBrowserMessage] = useState<string | null>(null);
  const [sourceStatus, setSourceStatus] = useState<SetupStatus | null>(null);
  const extension = useExtensionStatus();
  const extensionInstalled = extension.status === "installed";

  const refreshStatus = async () => {
    try {
      const response = await fetch("/api/setup/status", {
        credentials: "include",
      });
      if (response.ok) setSourceStatus(await response.json());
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

  const check = async () => {
    setChecking(true);
    setMessage(null);
    try {
      const response = await fetch("/api/apps?days=7", {
        credentials: "include",
      });
      if (!response.ok) {
        setMessage(
          response.status === 401
            ? "Your session expired. Sign in again."
            : "Could not read the tracker data.",
        );
        return;
      }
      const data = await response.json();
      if (
        data.totals?.minutes > 0 ||
        (data.today?.length ?? 0) > 0 ||
        (data.range?.length ?? 0) > 0
      ) {
        navigate("/app");
        return;
      }
      setMessage(
        "No usage yet. Open Liveit on your phone, grant the permissions, tap Start tracking, then check again.",
      );
    } catch {
      setMessage("Could not connect. Check your internet connection and try again.");
    } finally {
      setChecking(false);
      refreshStatus();
    }
  };

  const checkBrowser = async () => {
    setBrowserChecking(true);
    setBrowserMessage(null);
    try {
      const response = await fetch("/api/browser?days=1", {
        credentials: "include",
      });
      if (!response.ok) {
        setBrowserMessage(
          response.status === 401
            ? "Your session expired. Sign in again."
            : "Could not read the browser data.",
        );
        return;
      }
      const data = await response.json();
      if (data.has_data) {
        navigate("/app/browser");
        return;
      }
      setBrowserMessage(
        "No browser records yet. Install the extension below, browse a little, then check again.",
      );
    } catch {
      setBrowserMessage("Could not connect. Check your internet connection and try again.");
    } finally {
      setBrowserChecking(false);
      refreshStatus();
    }
  };

  const phoneBadge = sourceStatus ? (
    <span
      className={`badge ${sourceStatus.phone.connected ? "badge-live" : ""}`}
    >
      {sourceStatus.phone.connected
        ? `Connected · ${sourceStatus.phone.days}d`
        : "Not connected"}
    </span>
  ) : null;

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

  const phoneFirst = !platform.isDesktop;

  const contextBanner = (
    <section className="setup-banner">
      <span className="setup-banner-icon">
        {platform.isAndroid ? <Smartphone size={18} /> : <Globe2 size={18} />}
      </span>
      <div className="setup-banner-copy">
        <strong>
          {platform.isAndroid
            ? "You're on Android — start below"
            : platform.isMobile
              ? "You're on a phone — start below"
              : "You're on desktop — start with the browser"}
        </strong>
        <p>
          {platform.isDesktop
            ? "The extension is the fastest first data. Add the phone tracker after for the full picture."
            : "The phone tracker fills the whole dashboard. Add the browser extension on your laptop for site detail."}
        </p>
      </div>
      <span className="setup-banner-chip">
        {platform.isAndroid
          ? "Android"
          : platform.isFirefox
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
        subtitle="Liveit starts empty. Your phone fills it after you grant a few permissions — the web app can’t do that for you."
        actions={
          <Link to="/app" className="btn">
            Back to dashboard
          </Link>
        }
      />

      <div className="home-stack">
        {contextBanner}
        <section
          className="card setup-steps-card setup-source-card"
          style={{ order: phoneFirst ? 0 : 1 }}
        >
          <div className="card-head setup-source-head">
            <div className="setup-source-title">
              <span className="setup-source-icon">
                <Smartphone size={18} />
              </span>
              <div>
                <h2 className="card-title">On your Android phone</h2>
                <p className="card-sub">
                  Four steps, then the dashboard fills itself.
                </p>
              </div>
            </div>
            {phoneBadge}
          </div>
          <ol className="setup-steps setup-steps-rich">
            {steps.map((step, index) => (
              <li className="setup-step" key={step.title}>
                <span className="setup-index">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="setup-step-copy">
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="setup-check-row setup-check-bar">
            <div className="setup-check-copy">
              <span
                className={`setup-status-dot${
                  sourceStatus?.phone.connected ? " on" : ""
                }`}
              />
              <div>
                <strong>
                  {sourceStatus?.phone.connected
                    ? "Phone data is arriving"
                    : "Waiting for the first phone sync"}
                </strong>
                <span>
                  Start tracking on the phone first, then check for data.
                </span>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={check}
              disabled={checking}
            >
              <RefreshCw size={14} />
              {checking ? "Checking…" : "Check for data"}
            </button>
          </div>
          {message && (
            <p className="landing-alert setup-message" role="status">
              {message}
            </p>
          )}
        </section>

        <section
          className="card setup-steps-card setup-source-card"
          style={{ order: phoneFirst ? 1 : 0 }}
        >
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
                    window.postMessage({ type: "liveit-sync-now" }, "*")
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
                  Recommended for{" "}
                  {platform.isFirefox
                    ? "Firefox"
                    : platform.isChromium
                      ? "Chrome / Edge"
                      : "your browser"}
                </span>
                <strong>
                  {platform.isFirefox ? "Firefox build" : "Chrome / Edge build"}
                </strong>
                <p>
                  Unzip it, load it once, and leave it running. Hostnames only —
                  never page content or full URLs.
                </p>
              </div>
              <div className="setup-download-actions">
                {platform.isFirefox ? (
                  <>
                    <a
                      className="btn btn-primary"
                      href="/liveit-firefox.zip"
                      download
                    >
                      <Download size={14} />
                      Download Firefox
                    </a>
                    <a
                      className="btn"
                      href="/liveit-browser-extension.zip"
                      download
                    >
                      <Download size={14} />
                      Chrome / Edge
                    </a>
                  </>
                ) : (
                  <>
                    <a
                      className="btn btn-primary"
                      href="/liveit-browser-extension.zip"
                      download
                    >
                      <Download size={14} />
                      Download extension
                    </a>
                    <a className="btn" href="/liveit-firefox.zip" download>
                      <Download size={14} />
                      Firefox build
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
                <strong>Download and load it</strong>
                {platform.isFirefox ? (
                  <p>
                    Unzip the Firefox build, open{" "}
                    <code>about:debugging#/runtime/this-firefox</code>, choose{" "}
                    <em>Load Temporary Add-on</em> and pick{" "}
                    <code>manifest.json</code> inside the unzipped folder.
                  </p>
                ) : (
                  <p>
                    Unzip the download, open{" "}
                    <code>chrome://extensions</code>, turn on Developer mode,
                    choose <em>Load unpacked</em> and select the unzipped
                    folder.
                  </p>
                )}
              </div>
            </li>
            <li className="setup-step">
              <span className="setup-index">02</span>
              <div className="setup-step-copy">
                <strong>Already connected</strong>
                <p>
                  The extension comes pointed at hosted Liveit. Press Test in
                  the extension options to confirm it connects.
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

          {platform.isFirefox && (
            <div className="setup-callout">
              <Info size={14} />
              <p>
                Firefox removes temporary add-ons on restart. The free Firefox
                store listing keeps it installed permanently.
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
