import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BarChart3,
  Download,
  Globe2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { clientPlatform } from "../utils";
import type { SetupStatus } from "../types";

function phoneSteps(backendOrigin: string) {
  const backend = backendOrigin || "this site's address";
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
      title: "Point the app at this backend and start",
      body: `In the Android app set the backend URL to ${backend}, then tap Start tracking.`,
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
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  body: string;
  points: string[];
  hint?: string;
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
          <Link to="/app/setup" className="btn btn-primary">
            Set up tracking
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
    () => phoneSteps(platform.backendOrigin),
    [platform.backendOrigin],
  );
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [browserChecking, setBrowserChecking] = useState(false);
  const [browserMessage, setBrowserMessage] = useState<string | null>(null);
  const [sourceStatus, setSourceStatus] = useState<SetupStatus | null>(null);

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
      if (data.totals?.minutes > 0 || (data.today?.length ?? 0) > 0) {
        navigate("/app");
        return;
      }
      setMessage(
        "No usage yet. Open Liveit on your phone, grant the permissions, tap Start tracking, then check again.",
      );
    } catch {
      setMessage("Could not reach the backend. Is the stack running?");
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
      setBrowserMessage("Could not reach the backend.");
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
          className="card setup-steps-card"
          style={{ order: phoneFirst ? 0 : 1 }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">On your Android phone</h2>
              <p className="card-sub">
                Four steps, then the dashboard fills itself.
              </p>
            </div>
            {phoneBadge}
          </div>
          <ol className="setup-steps">
            {steps.map((step, index) => (
              <li key={step.title}>
                <span className="setup-index">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div>
                  <strong>{step.title}</strong>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="setup-check-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={check}
              disabled={checking}
            >
              <RefreshCw size={14} />
              {checking ? "Checking…" : "Check for data"}
            </button>
            <span className="field-hint">
              Start tracking on the phone first, then check.
            </span>
          </div>
          {message && (
            <p className="landing-alert setup-message" role="status">
              {message}
            </p>
          )}
        </section>

        <section
          className="card setup-steps-card"
          style={{ order: phoneFirst ? 1 : 0 }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">On your laptop browser</h2>
              <p className="card-sub">
                The extension counts the active tab by domain and syncs it here.
              </p>
            </div>
            {browserBadge}
          </div>
          <div className="setup-actions">
            {platform.isFirefox ? (
              <>
                <a
                  className="btn btn-primary"
                  href="/liveit-firefox.zip"
                  download
                >
                  <Download size={14} />
                  Download for Firefox
                </a>
                <a
                  className="btn"
                  href="/liveit-browser-extension.zip"
                  download
                >
                  <Download size={14} />
                  Chrome / Edge build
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
          <ol className="setup-steps">
            <li>
              <span className="setup-index">01</span>
              <div>
                <strong>Download and load it</strong>
                {platform.isFirefox ? (
                  <p>
                    Unzip the Firefox build, open{" "}
                    <code>about:debugging#/runtime/this-firefox</code>, choose{" "}
                    <em>Load Temporary Add-on</em> and pick{" "}
                    <code>manifest.json</code> inside the unzipped folder.
                    Firefox removes temporary add-ons on restart — the free
                    Firefox store listing fixes that permanently.
                  </p>
                ) : (
                  <p>
                    Unzip the download, open{" "}
                    <code>chrome://extensions</code>, turn on Developer mode,
                    choose <em>Load unpacked</em> and select the unzipped
                    folder. On Firefox, use the Firefox build with{" "}
                    <code>about:debugging#/runtime/this-firefox</code> →{" "}
                    <em>Load Temporary Add-on</em> instead.
                  </p>
                )}
              </div>
            </li>
            <li>
              <span className="setup-index">02</span>
              <div>
                <strong>Already connected</strong>
                <p>
                  The extension comes pointed at hosted Liveit. Press Test
                  in the extension options to confirm it connects.
                </p>
              </div>
            </li>
            <li>
              <span className="setup-index">03</span>
              <div>
                <strong>Browse normally</strong>
                <p>
                  It records minutes and visits per site, pauses when you
                  step away, and syncs every five minutes. Hostnames only —
                  never page content or full URLs.
                </p>
              </div>
            </li>
          </ol>
          <div className="setup-check-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={checkBrowser}
              disabled={browserChecking}
            >
              <RefreshCw size={14} />
              {browserChecking ? "Checking…" : "Check for browser data"}
            </button>
            <span className="field-hint">
              Browse a little first, then check.
            </span>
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
              <h2>Websites</h2>
              <p>
                Browser time is counted under the browser app, not per URL.
                Per-site detail would require a browser extension that you
                explicitly install.
              </p>
            </div>
          </section>
        </div>
      </div>
    </motion.main>
  );
}
