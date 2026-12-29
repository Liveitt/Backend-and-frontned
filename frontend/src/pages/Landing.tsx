import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { API_BASE } from "../api";
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  Check,
  Clock3,
  Database,
  Globe2,
  LockKeyhole,
  Timer,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { DonateLink } from "../components/DonateLink";
import { markDonated } from "../donate";
import { useApi } from "../hooks";
import type { FocusLockResponse } from "../types";

const FAQ = [
  {
    q: "What exactly does Liveit track?",
    a: "The Liveit browser extension records the active tab's hostname and time. It never records page content, full URLs, keystrokes, messages, the camera or the microphone.",
  },
  {
    q: "Does Liveit see my screen?",
    a: "No. The browser extension only sees the active tab's hostname — never page content.",
  },
  {
    q: "Does it track which websites I visit?",
    a: "Yes. It records the active site's hostname, minutes and visit count so your Browser page can show per-site history.",
  },
  {
    q: "Is my data private?",
    a: "Yes. Every account has its own isolated workspace, so your data is visible only to you. Device tokens are stored as hashes, Google is used only to sign in, and there are no ads, third-party analytics or tracking pixels.",
  },
  {
    q: "Where is my data stored?",
    a: "In Liveit's hosted database, protected in transit with HTTPS. It is linked to your account and never shared with other users. See the privacy policy for the full details.",
  },
  {
    q: "What do I need to use Liveit?",
    a: "A modern browser and the Liveit extension for Chrome, Edge or Firefox. The dashboard and focus mode both run on the web.",
  },
  {
    q: "Is there an Android app?",
    a: "Not yet. Liveit currently ships the browser extension. The Android app is planned and will join the same dashboard later.",
  },
  {
    q: "How does focus mode work?",
    a: "Start a focus block and Liveit blocks sites outside your allowlist, replacing them with a focus screen. You can stop the block at any time.",
  },
  {
    q: "How is focus time counted?",
    a: "Minutes spent on sites in your focus allowlist count as focus time, not as other browsing, so the same minute is never counted twice.",
  },
  {
    q: "Is Liveit really free?",
    a: "Yes — free forever, with no paid tier, trial or credit card. If it helps you, you can leave a voluntary donation through Buy me a coffee; donations buy nothing extra and are optional.",
  },
  {
    q: "How do I delete my data?",
    a: "Open the data deletion page or email the address listed there. You can also revoke browser tokens in Settings. Deleting your account removes your browsing history, profile and sign-in sessions.",
  },
];

const ERRORS: Record<string, string> = {
  not_allowed: "This Google account doesn’t have access. Try another account.",
  not_configured: "Sign-in is temporarily unavailable. Please try again later.",
  email_taken:
    "This email is already linked to a different Google account. Sign in with that account.",
  unverified:
    "Your Google email address isn’t verified. Verify it with Google and try again.",
  error: "We couldn’t complete sign-in. Sign in to try again.",
  state: "Your sign-in session expired. Sign in to continue.",
  redirect_mismatch: "Sign-in is temporarily unavailable. Please try again.",
};

type TourItem = {
  id: string;
  label: string;
  eyebrow: string;
  title: string;
  description: string;
  points: string[];
  image: string;
  alt: string;
};

const TOUR: TourItem[] = [
  {
    id: "browser",
    label: "Browser",
    eyebrow: "Web attention",
    title: "Your browsing, by site.",
    description:
      "The Liveit extension records active-tab time and visits by hostname, so your web attention is clear.",
    points: [
      "Chrome, Edge and Firefox",
      "Hostnames only — no URLs or page content",
      "Daily, weekly and yearly views",
    ],
    image: "/tour-browser.png",
    alt: "Liveit Browser screen with the browser analysis and site timeline.",
  },
  {
    id: "focus",
    label: "Focus",
    eyebrow: "Deep work",
    title: "Focus that follows through.",
    description:
      "Choose a method, start a block, and let Liveit keep distracting sites out of the way while you work.",
    points: [
      "Pomodoro, 52/17, deep work and sprint",
      "Completed blocks are logged automatically",
      "Works with the browser extension",
    ],
    image: "/tour-focus.png",
    alt: "Liveit Focus screen with the timer ring and focus methods.",
  },
];

const HEAT_CELLS = Array.from({ length: 72 }, (_, index) => {
  const column = index % 12;
  if (column < 3) return 0;
  if (index % 7 === 0) return 1;
  if (index % 5 === 0) return 2;
  if (index % 3 === 0) return 3;
  if (index % 2 === 0) return 4;
  return 5;
});

const HEAT_COLORS = [
  "#211e1a",
  "#0a2313",
  "#0e351a",
  "#135024",
  "#1a7333",
  "#30d158",
];

const MINI_SESSIONS = [
  { left: 17, width: 4 },
  { left: 29, width: 6 },
  { left: 48, width: 3 },
  { left: 61, width: 8 },
  { left: 77, width: 5 },
];

const MINI_BARS = [12, 8, 22, 35, 18, 14, 24, 42, 30, 17, 12, 20, 34, 48, 28, 19, 14, 26, 38, 54, 32, 23, 16, 10];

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

function MiniHeat() {
  return (
    <div className="mini-heat" aria-hidden="true">
      {HEAT_CELLS.map((level, index) => (
        <i key={index} style={{ background: HEAT_COLORS[level] }} />
      ))}
    </div>
  );
}

function MiniTimeline() {
  return (
    <div className="mini-timeline" aria-hidden="true">
      {MINI_SESSIONS.map((session, index) => (
        <div className="mini-timeline-row" key={index}>
          <span className="mini-timeline-grid" style={{ left: "25%" }} />
          <span className="mini-timeline-grid" style={{ left: "50%" }} />
          <span className="mini-timeline-grid" style={{ left: "75%" }} />
          <i
            style={{
              left: `${session.left}%`,
              width: `${session.width}%`,
            }}
          />
        </div>
      ))}
    </div>
  );
}

function MiniBars() {
  return (
    <div className="mini-bars" aria-hidden="true">
      {MINI_BARS.map((value, index) => (
        <span key={index}>
          <i style={{ height: `${Math.max(8, value)}%` }} />
        </span>
      ))}
    </div>
  );
}

function MiniRing() {
  return (
    <div className="mini-ring" aria-hidden="true">
      <div className="mini-ring-track" />
      <div className="mini-ring-inner">
        <strong>25:00</strong>
        <span>ready</span>
      </div>
    </div>
  );
}

function RevealGroup({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -32px 0px" },
    );
    observer.observe(node);
    // Never leave a section invisible if the observer cannot fire (printing,
    // full-page capture, reduced-motion tooling, or an unusual viewport).
    const fallback = window.setTimeout(() => setVisible(true), 1600);
    return () => {
      observer.disconnect();
      window.clearTimeout(fallback);
    };
  }, []);
  return (
    <div
      ref={ref}
      className={`${className} reveal-group${visible ? " is-visible" : ""}`}
    >
      {children}
    </div>
  );
}

export function LandingPage() {
  const { user, loading, logout } = useAuth();
  const lock = useApi<FocusLockResponse>(user ? "/focus/lock" : null);
  const focusActive = Boolean(lock.data?.active);
  const [config, setConfig] = useState<{ google: boolean } | null>(null);
  const [tour, setTour] = useState("browser");
  const [isScrolled, setIsScrolled] = useState(false);

  // Read the OAuth error once, then strip it from the URL below so a stale
  // failed-login redirect doesn't keep showing after the user signs in.
  const [{ authError, failedRedirect }] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      authError: params.get("auth"),
      failedRedirect: params.get("redirect_uri"),
    };
  });

  // A completed sign-in must land in the workspace, not on the marketing
  // page with an "Open dashboard" button. The OAuth callback already targets
  // /app, but a slow cookie, a prefetched shell or a redirect through "/"
  // could leave the authenticated landing page mounted. Send it on even if
  // the URL still carries an old ?auth= error from an earlier attempt.
  useEffect(() => {
    if (loading) return;
    if (user) {
      // Full navigation so the extension's content script boots under /app.
      // A client-side transition from a public page leaves the bridge loaded
      // under the public route, which deliberately refuses privileged commands.
      window.location.replace("/app");
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (!params.has("auth") && !params.has("redirect_uri")) return;
    params.delete("auth");
    params.delete("redirect_uri");
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, [loading, user]);

  useEffect(() => {
    fetch(`${API_BASE}/api/auth/config`, { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        if (value) setConfig(value);
        else setConfig({ google: false });
      })
      .catch(() => setConfig({ google: false }));
  }, []);
  
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const signOut = async () => {
    if (focusActive) return;
    try {
      await logout();
      window.location.reload();
    } catch (cause) {
      window.alert(
        cause instanceof Error ? cause.message : "Could not sign out",
      );
    }
  };

  const message =
    !loading && !user && authError
      ? failedRedirect
        ? "Sign-in is temporarily unavailable. Please try again in a moment."
        : ERRORS[authError] ??
          "We couldn't complete sign-in. Sign in to try again."
      : null;
  const activeTour = TOUR.find((item) => item.id === tour) ?? TOUR[0];

  return (
    <main className="landing">
      <header className={`landing-nav ${isScrolled ? 'scrolled' : ''}`}>
        <a className="landing-brand" href="/">
          <span className="brand-mark">
            <span className="brand-pulse" />
          </span>
          <span className="brand-word">
            liveit<span className="brand-dot">.</span>
          </span>
        </a>
        <nav className="landing-menu" aria-label="Product">
          <a href="#features">Features</a>
          <a href="#interface">Interface</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">FAQ</a>
          <Link to="/about">About</Link>
        </nav>
        <div className="landing-nav-right">
          <DonateLink
            className="landing-donate"
            label="Support"
            onDonate={markDonated}
          />
          {user ? (
            <a className="landing-nav-link" href="/app">
              Open dashboard
            </a>
          ) : !loading && config?.google ? (
            <a className="landing-nav-link" href={`${API_BASE}/api/auth/google/login`}>
              Sign in
            </a>
          ) : (
            <a className="landing-nav-link" href="#join">
              Sign in
            </a>
          )}
        </div>
      </header>

      <section className="landing-hero">
        <span className="eyebrow">Take back your time</span>
        <h1>
          Know where your
          <br />
          <em>attention goes.</em>
        </h1>
        <p className="landing-sub">
          A private dashboard that shows exactly how you spend your time on the
          web — then helps you focus on what actually matters. No judgment. Just
          clarity.
        </p>

        <div className="landing-cta" id="join">
          {user ? (
            <>
              <a className="google-btn google-btn-large" href="/app">
                Open Your Dashboard
                <ArrowRight size={18} />
              </a>
              <button
                type="button"
                className="landing-signout"
                onClick={signOut}
                disabled={focusActive}
                title={
                  focusActive
                    ? "Focus mode is active. Finish it in Focus to sign out."
                    : undefined
                }
              >
                {focusActive ? "Focus mode active" : "Sign out"}
              </button>
            </>
          ) : config === null || loading ? (
            <span className="google-btn google-btn-large is-loading">Loading...</span>
          ) : (
            <>
              {config.google ? (
                <a
                  className="google-btn google-btn-large"
                  href={`${API_BASE}/api/auth/google/login`}
                >
                  <GoogleMark />
                  Start Free with Google
                </a>
              ) : (
                <span className="google-btn google-btn-large is-loading">
                  Sign-in temporarily unavailable
                </span>
              )}
              <p className="landing-note-inline">
                Free forever · No credit card · 2-minute setup
              </p>
            </>
          )}
        </div>

        <p className="landing-legal-consent">
          By continuing, you agree to our{" "}
          <Link to="/terms">Terms of Service</Link> and acknowledge our{" "}
          <Link to="/privacy">Privacy Policy</Link>.
        </p>

        {message && (
          <p className="landing-alert" role="status">
            {message}
          </p>
        )}
      </section>
      
      <RevealGroup className="landing-showcase">
        <div className="showcase-frame">
          <div className="showcase-bar">
            <span />
            <span />
            <span />
            <em>liveit / browser</em>
          </div>
          <div className="showcase-body">
            <img
              src="/tour-browser.png"
              alt="The Liveit browser dashboard with the browse map, daily summary and site breakdown."
              width={1430}
              height={1283}
            />
          </div>
        </div>

        <div className="showcase-float float-heat">
          <div className="float-head">
            <span>Focus map</span>
            <em>4 months</em>
          </div>
          <MiniHeat />
          <div className="float-foot">
            quiet <i className="float-dot" /> deep
          </div>
        </div>

        <div className="showcase-float float-timeline">
          <div className="float-head">
            <span>Open → close</span>
            <em>14 days</em>
          </div>
          <MiniTimeline />
          <div className="float-foot">one mark = one visit</div>
        </div>
      </RevealGroup>
      <p className="landing-shot-caption">
        Dashboard preview with sample data. Your own workspace starts empty and
        fills as you track.
      </p>

      <section className="landing-section" id="features">
        <div className="landing-section-head">
          <span className="landing-kicker">Built for clarity</span>
          <h2>Everything you need to understand your attention.</h2>
          <p className="landing-lede">
            From a daily overview to the detail behind a single site, Liveit
            turns raw activity into decisions you can act on — without adding
            more noise to your day.
          </p>
        </div>

        <div className="landing-features">
          <div className="feature-group">
            <div className="feature-group-head">
              <h3>Understand</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><CalendarDays size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Browse map</strong><em>Daily view</em></div>
                  <p>A month, four-month and full-year view of your browsing, by day.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Globe2 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Site breakdown</strong><em>Per hostname</em></div>
                  <p>Minutes and check-ins for every site, grouped by category.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Clock3 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Daily average</strong><em>Trends</em></div>
                  <p>Your typical browsing day, with your busiest site and active days.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <h3>Focus</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><Timer size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Focus timer</strong><em>Sessions</em></div>
                  <p>Pomodoro, 52/17, deep work and sprints, with completed blocks logged automatically.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><LockKeyhole size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Site blocking</strong><em>Focus</em></div>
                  <p>When a focus block runs, distracting sites step aside until you're done.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Check size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Your allowlist</strong><em>Control</em></div>
                  <p>Keep the sites you need — docs, notes, music — available during focus.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <h3>Connect</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><Globe2 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Browser extension</strong><em>Desktop</em></div>
                  <p>Active-tab time by site on Chrome, Edge and Firefox — never page contents.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Database size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Private by design</strong><em>Security</em></div>
                  <p>Every account is isolated, device tokens are hashed, and your data is never shared.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><LockKeyhole size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Hostnames only</strong><em>Privacy</em></div>
                  <p>No full URLs, page content, keystrokes or passwords — ever.</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="landing-feature-note">
          Liveit starts empty. Install the browser extension and your own numbers
          appear — no sample rows, no ads, no data sharing. The Android app is
          coming later; the browser extension is the tracker available today.
        </p>
      </section>

      <section className="landing-section" id="interface">
        <div className="landing-section-head">
          <span className="landing-kicker">A closer look</span>
          <h2>Designed to be read in seconds.</h2>
          <p className="landing-lede">
            Open any screen and the answer is already there: where the time
            went, what changed, and what to do next.
          </p>
        </div>

        <div className="landing-tour">
          <div className="tour-tabs" role="tablist" aria-label="Interface screens">
            {TOUR.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === tour}
                className={`tour-tab${item.id === tour ? " active" : ""}`}
                onClick={() => setTour(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div
            className="tour-panel"
            role="tabpanel"
            aria-label={activeTour.label}
          >
            <div className="tour-visual">
              <div className="tour-window">
                <div className="tour-window-bar">
                  <span />
                  <span />
                  <span />
                  <em>liveit / {activeTour.label}</em>
                </div>
                <div className="tour-window-body">
                  <img src={activeTour.image} alt={activeTour.alt} decoding="async" />
                </div>
              </div>
            </div>

            <div className="tour-copy">
              <span className="landing-kicker">{activeTour.eyebrow}</span>
              <h3>{activeTour.title}</h3>
              <p>{activeTour.description}</p>
              <ul className="tour-points">
                {activeTour.points.map((point) => (
                  <li key={point}>
                    <Check size={14} /> {point}
                  </li>
                ))}
              </ul>
              <span className="tour-note">Preview shown with sample data.</span>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section">
        <div className="landing-section-head">
          <span className="landing-kicker">The details</span>
          <h2>Designed to stay out of your way.</h2>
          <p className="landing-lede">
            A few clear pieces do the work: a focus map, a 24-hour average, a
            visit timeline and a timer that follows through.
          </p>
        </div>

        <RevealGroup className="landing-bento">
          <article className="bento-card bento-wide">
            <div className="bento-ui">
              <MiniHeat />
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <CalendarDays size={13} /> Focus map
              </span>
              <h3>Consistency you can see.</h3>
              <p>
                Each square is a day, and green is browsing time. Zoom out to four
                months or the full year.
              </p>
            </div>
          </article>

          <article className="bento-card">
            <div className="bento-ui bento-chart">
              <MiniBars />
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <Clock3 size={13} /> Daily average
              </span>
              <h3>Your average browsing day.</h3>
              <p>
                Active time and quiet time in a single shape, averaged across the
                days you actually browsed.
              </p>
            </div>
          </article>

          <article className="bento-card">
            <div className="bento-ui bento-timeline">
              <MiniTimeline />
              <span className="bento-axis">00:00 · 06:00 · 12:00 · 18:00 · 24:00</span>
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <BarChart3 size={13} /> Open → close
              </span>
              <h3>Know when the day slips away.</h3>
              <p>
                Every visit has a start and an end. Read the timeline to find
                late-night sessions and the hours that disappear.
              </p>
            </div>
          </article>

          <article className="bento-card">
            <div className="bento-ui bento-ring-wrap">
              <MiniRing />
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <Timer size={13} /> Focus mode
              </span>
              <h3>Focus that holds the line.</h3>
              <p>
                While a block runs, distracting sites stay blocked until the
                timer ends. Sites you allow stay reachable.
              </p>
            </div>
          </article>

        </RevealGroup>
      </section>

      <section className="landing-section" id="privacy">
        <div className="landing-section-head">
          <span className="landing-kicker">Privacy</span>
          <h2>Private by design, not as an afterthought.</h2>
          <p className="landing-lede">
            Your attention data is personal. Liveit keeps it that way: no ads,
            no tracking pixels, and no way for another account to see your
            workspace.
          </p>
        </div>

        <dl className="landing-permissions">
          <div>
            <dt>Browser time</dt>
            <dd>Active tab hostnames and minutes only. Never full URLs, page content, keystrokes or passwords.</dd>
          </div>
          <div>
            <dt>Your account, isolated</dt>
            <dd>Per-account data isolation, hashed device tokens and HTTPS in transit. Only you can read your history.</dd>
          </div>
          <div>
            <dt>What we never collect</dt>
            <dd>Page contents, form fields, messages, camera or microphone. Liveit only needs the hostname.</dd>
          </div>
        </dl>
      </section>

      <section className="landing-section" id="faq">
        <div className="landing-section-head">
          <span className="landing-kicker">FAQ</span>
          <h2>Questions, answered.</h2>
        </div>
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

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} Liveit</span>
        <nav className="landing-legal" aria-label="Legal">
          <Link to="/about">About</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/cookies">Cookies</Link>
          <Link to="/data-deletion">Data deletion</Link>
          <Link to="/accessibility">Accessibility</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/complaints">Complaints</Link>
          <DonateLink />
        </nav>
        <span>Private by design · No ads</span>
      </footer>
    </main>
  );
}
