import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BarChart3,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { PageHeader } from "../components/PageHeader";

const STEPS = [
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
    body: "In the Android app set the backend URL to http://<your-computer-LAN-IP>:8010, then tap Start tracking.",
  },
];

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

export function SetupPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
    }
  };

  return (
    <motion.main
      className="page"
    >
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
        <section className="card setup-steps-card">
          <div className="card-head">
            <div>
              <h2 className="card-title">On your Android phone</h2>
              <p className="card-sub">Four steps, then the dashboard fills itself.</p>
            </div>
          </div>
          <ol className="setup-steps">
            {STEPS.map((step, index) => (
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
