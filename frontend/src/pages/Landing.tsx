import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";

const ERRORS: Record<string, string> = {
  not_allowed: "That Google account isn’t allowed in this workspace.",
  not_configured:
    "Google sign-in isn’t set up here. Add your Google client credentials to turn it on.",
  error: "Google sign-in didn’t finish. Please try again.",
  state: "The sign-in session expired. Please try again.",
};

const FAQ = [
  {
    q: "Does it read my screen?",
    a: "No. It counts app time and taps. It does not read what you see or type.",
  },
  {
    q: "Does it track websites?",
    a: "No. It sees the browser app, not the pages you visit.",
  },
  {
    q: "Where is my data?",
    a: "On the computer that runs Liveit.",
  },
  {
    q: "Can I delete it?",
    a: "Yes. The Data deletion page explains how.",
  },
  {
    q: "Is focus mode a lock?",
    a: "No. Other apps go home while a timer runs. You can turn it off in Android Settings.",
  },
];

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function LandingPage() {
  const { user, loading, logout } = useAuth();
  const [config, setConfig] = useState<{ google: boolean } | null>(null);

  const authError = new URLSearchParams(window.location.search).get("auth");

  useEffect(() => {
    fetch("/api/auth/config", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => setConfig(value ?? { google: false }))
      .catch(() => setConfig({ google: false }));
  }, []);

  const signOut = async () => {
    await logout();
    window.location.reload();
  };

  const message = authError ? ERRORS[authError] : null;

  return (
    <motion.main
      className="landing"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
    >
      <header className="landing-nav">
        <a className="landing-brand" href="/">
          <span className="brand-mark">
            <span className="brand-pulse" />
          </span>
          <span className="brand-word">
            liveit<span className="brand-dot">.</span>
          </span>
        </a>
        <nav className="landing-menu" aria-label="Sections">
          <a href="#about">About</a>
          <a href="#how">How it works</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">Questions</a>
        </nav>
        <div className="landing-nav-right">
          {user ? (
            <a className="btn btn-primary" href="/app">
              Open dashboard
            </a>
          ) : (
            <a className="landing-nav-link" href="#join">
              Sign in
            </a>
          )}
        </div>
      </header>

      <section className="landing-intro" id="top">
        <span className="eyebrow">A simple phone-time record</span>
        <h1>See where your phone time goes.</h1>
        <p className="landing-sub">
          Liveit shows how long you spend in each app, in one simple daily view.
          It runs on your own computer.
        </p>

        <div className="landing-cta" id="join">
          {user ? (
            <>
              <a className="google-btn" href="/app">
                Open dashboard
                <ArrowRight size={16} />
              </a>
              <button type="button" className="landing-signout" onClick={signOut}>
                Sign out
              </button>
            </>
          ) : config === null || loading ? (
            <span className="google-btn is-loading">Preparing sign-in…</span>
          ) : config.google ? (
            <a className="google-btn" href="/api/auth/google/login">
              <GoogleMark />
              Continue with Google
            </a>
          ) : (
            <span className="google-btn is-loading">
              Google sign-in not configured
            </span>
          )}
        </div>

        {!user && config && !config.google && (
          <p className="landing-setup-note">
            Add a Google client ID and secret to this installation to enable
            sign-in.
          </p>
        )}

        <p className="landing-note">
          Android app + web page · your data stays with you.
        </p>
        <p className="landing-legal-consent">
          By continuing, you agree to our <Link to="/terms">Terms</Link> and
          acknowledge our <Link to="/privacy">Privacy Policy</Link>.
        </p>

        {message && (
          <p className="landing-alert" role="status">
            {message}
          </p>
        )}
      </section>

      <section className="landing-editorial" id="about">
        <span className="landing-kicker">What it is</span>
        <h2>A simple record of your phone.</h2>
        <p className="landing-prose">
          Liveit has two parts. A small Android app counts your app time. A web
          page shows it as a simple day view, a green calendar and a focus timer.
        </p>
        <p className="landing-prose">It counts:</p>
        <ul className="landing-points">
          <li>Time in each app</li>
          <li>How often you open apps</li>
          <li>Taps and short-video scrolls</li>
          <li>Focus time</li>
        </ul>
        <p className="landing-editorial-note">
          It does not read your screen, messages, websites or passwords. It is
          not a social network or a medical device.
        </p>
        <span className="landing-green-rule" aria-hidden="true" />
      </section>

      <section className="landing-editorial" id="how">
        <span className="landing-kicker">How it works</span>
        <h2>Three short steps.</h2>
        <ol className="landing-numbered">
          <li>
            <span>01</span>
            <div>
              <h3>Put the app on your phone</h3>
              <p>Install the Liveit Android app on the phone you use.</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <h3>Say yes to access</h3>
              <p>
                Allow usage and accessibility access when Android asks. These
                let Liveit count app time and taps.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <h3>Sign in and look at your day</h3>
              <p>The page is empty until your phone sends its first record.</p>
            </div>
          </li>
        </ol>
        <p className="landing-editorial-note">
          <strong>Focus mode.</strong> Pick the apps you want to keep. Other apps
          go home while the timer runs. You can turn it off in Android Settings.
        </p>
      </section>

      <section className="landing-editorial" id="privacy">
        <span className="landing-kicker">Privacy</span>
        <h2>Your data stays with you.</h2>
        <p className="landing-prose">
          Liveit saves your data on the computer that runs it. Google is only
          used to sign in. There is no Liveit cloud and no advertising.
        </p>
        <p className="landing-editorial-note">
          Read the <Link to="/privacy">Privacy Policy</Link>,{" "}
          <Link to="/cookies">Cookie Policy</Link> or{" "}
          <Link to="/data-deletion">Data Deletion</Link> page for the details.
        </p>
      </section>

      <section className="landing-editorial" id="faq">
        <span className="landing-kicker">Questions</span>
        <h2>Short answers.</h2>
        <div className="landing-faq">
          {FAQ.map((item) => (
            <details key={item.q}>
              <summary>
                {item.q}
                <span aria-hidden="true">+</span>
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="landing-closing">
        <span className="landing-kicker">Start</span>
        <h2>Sign in to see your day.</h2>
        <p>The page starts empty until your phone sends its first record.</p>
        {user ? (
          <a className="btn btn-primary" href="/app">
            Open dashboard <ArrowRight size={15} />
          </a>
        ) : (
          <a className="btn btn-primary" href="#join">
            Sign in <ArrowRight size={15} />
          </a>
        )}
      </section>

      <footer className="landing-footer">
        <span>liveit — a simple time record.</span>
        <nav className="landing-legal" aria-label="Legal">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/cookies">Cookies</Link>
          <Link to="/data-deletion">Data deletion</Link>
          <Link to="/accessibility">Accessibility</Link>
          <Link to="/contact">Contact</Link>
        </nav>
        <span>One workspace · runs on your computer</span>
      </footer>
    </motion.main>
  );
}
