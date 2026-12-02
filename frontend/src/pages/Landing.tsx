import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity as ActivityIcon,
  ArrowRight,
  BarChart3,
  CalendarDays,
  Check,
  Clock3,
  Database,
  Globe2,
  LayoutDashboard,
  LineChart,
  LockKeyhole,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Timer,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useApi } from "../hooks";
import type { FocusLockResponse } from "../types";

const FAQ = [
  {
    q: "Does Liveit see my screen?",
    a: "No. The Android tracker reads foreground app time, app opens and accessibility events. It does not read screen contents, typed text, messages or browsing URLs.",
  },
  {
    q: "Does it track websites?",
    a: "Browser time is recorded as the browser app, not per site. Per-site history would need a separate browser extension.",
  },
  {
    q: "Where is my data stored?",
    a: "In your hosted FastAPI backend and its Postgres database. Google is used only to sign in — there are no ads, analytics or other cloud services.",
  },
  {
    q: "Do I need an Android phone?",
    a: "Yes, for app usage, reels and the heatmap. The focus timer on the web works without a phone, but it can only log focus blocks; it cannot read another device's screen time.",
  },
  {
    q: "What does focus mode do?",
    a: "While a focus block runs, the Android app sends apps outside your allowlist back to the home screen. The home screen, phone, keyboard, notifications and Settings stay available. It is an accessibility-based aid, and you can turn it off in Android Settings.",
  },
  {
    q: "How is focus time counted?",
    a: "Apps on your focus allowlist count as focus time rather than other screen time, so the same minute is not counted twice.",
  },
  {
    q: "How do I delete my data?",
    a: "Sign out to end the session, use the data-deletion page for a request, or remove the Docker volume if you host it yourself.",
  },
];

const ERRORS: Record<string, string> = {
  not_allowed: "That Google account isn’t allowed in this workspace.",
  not_configured:
    "Google sign-in isn’t configured on this installation. Add your Google client credentials to enable sign-in.",
  error: "Google sign-in didn’t finish. Please try again.",
  state: "The sign-in session expired. Please try again.",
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
  phone?: boolean;
};

const TOUR: TourItem[] = [
  {
    id: "overview",
    label: "Overview",
    eyebrow: "The home screen",
    title: "The month, at a glance.",
    description:
      "A four-month focus map, today's summary and where app time went. The arrow opens the full year; any day opens its report.",
    points: [
      "Four-month heatmap with a full-year toggle",
      "Today's focus, screen time and top app",
      "Click any day for phone, focus, apps and reels",
    ],
    image: "/tour-overview.png",
    alt: "Liveit Overview screen with the focus map, summary stats and app breakdown.",
  },
  {
    id: "your-day",
    label: "Avg usage",
    eyebrow: "The 24-hour average",
    title: "What an average day contains.",
    description:
      "Phone time out of 24 hours, split into focus apps, other screen and off-screen time, with first open, last close, tomorrow's projection and a 24-hour wheel.",
    points: [
      "Average phone time and share of the day",
      "First open, last close, visits and apps per day",
      "A stacked 24-hour chart and plain-language insights",
    ],
    image: "/tour-your-day.png",
    alt: "Liveit Avg usage screen with the average day summary, forecast and 24-hour wheel.",
  },
  {
    id: "activity",
    label: "Activity",
    eyebrow: "Today, then the range",
    title: "Every app, then the pattern.",
    description:
      "Today's app table first: time, opens, taps, reels, last closed and average visit. Below it, the overall analysis across the selected range.",
    points: [
      "Today's usage with focus apps tagged",
      "Most-used app for the week or month",
      "Open → close timeline and category totals",
    ],
    image: "/tour-activity.png",
    alt: "Liveit Activity screen with the usage table and overall analysis.",
  },
  {
    id: "app",
    label: "App analysis",
    eyebrow: "One app at a time",
    title: "When it opens and closes.",
    description:
      "A hero daily average, a preview, a selected-day app timeline and an interactive Time / Opens chart, all with a clear explanation of what each number means.",
    points: [
      "A hero number with period trend and sparkline",
      "Exact open → close times for each recorded visit",
      "Hourly, weekday and visit-length charts",
    ],
    image: "/tour-app.png",
    alt: "Liveit app analysis screen with the hero, numbers and open-close timeline.",
  },
  {
    id: "browser",
    label: "Browser",
    eyebrow: "The laptop",
    title: "Tabs, by domain.",
    description:
      "A browser extension counts the active tab by hostname and syncs it to the same backend. Each site gets its own timeline, daily totals and category.",
    points: [
      "Active tab only, by domain",
      "No full URLs, paths or page content",
      "Separate from phone app time",
    ],
    image: "/tour-browser.png",
    alt: "Liveit Browser screen with the browser analysis and site timeline.",
  },
  {
    id: "focus",
    label: "Focus",
    eyebrow: "The timer",
    title: "A block that holds the line.",
    description:
      "Pomodoro, 52/17, deep work and sprint. While a block runs, the phone sends apps outside your allowlist home, so the next 25 minutes are not a negotiation.",
    points: [
      "Four focus methods with a working timer",
      "Completed blocks are logged to the day",
      "The Android lock follows the timer",
    ],
    image: "/tour-focus.png",
    alt: "Liveit Focus screen with the timer ring and focus methods.",
  },
  {
    id: "phone",
    label: "On a phone",
    eyebrow: "The small screen",
    title: "The same workspace, smaller.",
    description:
      "The web dashboard reflows to a phone. The Android tracker is a separate app that records usage and runs focus mode; both point at the same backend.",
    points: [
      "The dashboard works on any current phone browser",
      "The Android app records app time and reels",
      "Both clients read the same hosted backend",
    ],
    image: "/tour-android.png",
    alt: "The Liveit dashboard at phone width.",
    phone: true,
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
    return () => observer.disconnect();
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
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const focusActive = Boolean(lock.data?.active);
  const [config, setConfig] = useState<{ google: boolean } | null>(null);
  const [tour, setTour] = useState("overview");

  const authError = new URLSearchParams(window.location.search).get("auth");
  const failedRedirect = new URLSearchParams(window.location.search).get(
    "redirect_uri",
  );

  useEffect(() => {
    fetch("/api/auth/config", { credentials: "include" })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        if (value) setConfig(value);
        else setConfig({ google: false });
      })
      .catch(() => setConfig({ google: false }));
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
    authError === "redirect_mismatch"
      ? `Google sign-in is not fully configured. Add ${
          failedRedirect ?? "https://liveit.fastapicloud.dev/api/auth/google/callback"
        } to the OAuth client's Authorized redirect URIs in Google Cloud Console, then try again.`
      : authError
        ? ERRORS[authError]
        : null;
  const activeTour = TOUR.find((item) => item.id === tour) ?? TOUR[0];

  return (
    <main className="landing">
      <header className="landing-nav">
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
          <a href="#how">How it fits</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="landing-nav-right">
          <Link to="/demo" className="landing-nav-link">
            Live demo
          </Link>
          {user ? (
            <a className="landing-nav-link" href="/app">
              Open dashboard
            </a>
          ) : (
            <a className="landing-nav-link" href="#join">
              Sign in
            </a>
          )}
        </div>
      </header>

      <section className="landing-hero">
        <span className="eyebrow">Time, focus and attention</span>
        <h1>
          See the shape
          <br />
          <em>of your day.</em>
        </h1>
        <p className="landing-sub">
          Liveit is a single-person workspace for the time your phone and browser
          take, and the focus you give back. An Android tracker records the
          phone; a browser extension can record laptop tabs. A hosted backend
          turns them into a heatmap, a daily average with tomorrow's forecast,
          a 24-hour wheel and per-site visit timelines.
        </p>

        <div className="landing-cta" id="join">
          {user ? (
            <>
              <a className="google-btn" href="/app">
                Open dashboard
                <ArrowRight size={16} />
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
                {focusActive ? "Focus mode · sign-out locked" : "Sign out"}
              </button>
            </>
          ) : config === null || loading ? (
            <span className="google-btn is-loading">Preparing sign-in…</span>
          ) : (
            <>
              {config.google ? (
                <a className="google-btn" href="/api/auth/google/login">
                  <GoogleMark />
                  Continue with Google
                </a>
              ) : (
                <span className="google-btn is-loading">
                  Google sign-in not configured
                </span>
              )}
              {!config.google && (
                <span className="landing-setup-note">
                  Add a Google client ID and secret to this installation to
                  enable sign-in.
                </span>
              )}
            </>
          )}
        </div>

        <Link to="/demo" className="landing-demo-link">
          Explore the live demo
          <ArrowRight size={15} />
        </Link>

        <p className="landing-note">
          {user
            ? `Signed in as ${user.email}.`
            : "Sign in or create your account with Google. Your workspace is created on first sign-in."}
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

      <RevealGroup className="landing-showcase">
        <div className="showcase-frame">
          <div className="showcase-bar">
            <span />
            <span />
            <span />
            <em>liveit / overview</em>
          </div>
          <div className="showcase-body">
            <img
              src="/dashboard.png"
              alt="The Liveit dashboard showing the focus map, daily summary and app breakdown."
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
        Dashboard preview from a sample workspace. Your own figures appear after
        the tracker syncs.
      </p>

      <section className="landing-section" id="features">
        <div className="landing-section-head">
          <span className="landing-kicker">What's inside</span>
          <h2>Everything in one workspace.</h2>
          <p className="landing-lede">
            One web dashboard, one Android tracker and one hosted backend. Here
            is every part of the product, and what each one is for.
          </p>
        </div>

        <div className="landing-features">
          <div className="feature-group">
            <div className="feature-group-head">
              <span>01</span>
              <h3>Read the day</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><CalendarDays size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Focus map</strong><em>Home</em></div>
                  <p>Four months by default, the full year on demand. Click any day for its report.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Sparkles size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Insights</strong><em>Web</em></div>
                  <p>Week-over-week movement, app and category movers, late-night habits, streaks and a CSV export.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Clock3 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Avg usage</strong><em>Report</em></div>
                  <p>24-hour average, focus / other screen / off screen, first open, last close, tomorrow's projection and a 24-hour wheel.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><ActivityIcon size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Activity</strong><em>Web</em></div>
                  <p>Today's app table with opens, taps, reels, last closed and average visit, plus the overall analysis.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><LineChart size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>App analysis</strong><em>Web</em></div>
                  <p>One app's hero average, period trend, open → close timeline, hourly, weekday and visit-length charts.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <span>02</span>
              <h3>Do the work</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><Timer size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Focus timer</strong><em>Web</em></div>
                  <p>Pomodoro, 52/17, deep work and sprint. Completed blocks are logged to the day.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><LockKeyhole size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Phone focus lock</strong><em>Android</em></div>
                  <p>While a block runs, apps outside the allowlist are sent home. Essentials stay reachable.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Check size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Allowlist</strong><em>Settings</em></div>
                  <p>Pick the apps that survive focus. Focus apps count as focus, not other screen.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <span>03</span>
              <h3>Capture and keep</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><Smartphone size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Android tracker</strong><em>Android</em></div>
                  <p>App time, opens, taps, reels and open → close sessions from usage and accessibility events.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Globe2 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Browser tracker</strong><em>Extension</em></div>
                  <p>A browser extension counts active tabs by domain and syncs separately from the phone.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Settings2 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Setup</strong><em>Web</em></div>
                  <p>Usage access, Accessibility, backend URL and a check-for-data step.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><SlidersHorizontal size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Settings</strong><em>Web</em></div>
                  <p>Tracking switches for app time, opens, taps and reels; account and legal links.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Database size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Hosted backend</strong><em>Cloud</em></div>
                  <p>FastAPI on FastAPI Cloud with a Postgres database. Google sign-in gates the dashboard.</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p className="landing-feature-note">
          The app starts empty. Screenshots and examples use a sample workspace;
          your own data appears after the phone syncs.
        </p>
      </section>

      <section className="landing-section" id="interface">
        <div className="landing-section-head">
          <span className="landing-kicker">The interface</span>
          <h2>Every screen has one job.</h2>
          <p className="landing-lede">
            Take a short tour of the workspace: the overview, the average day,
            activity, one app's full analysis, focus and the phone layout.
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
            className={`tour-panel${activeTour.phone ? " is-phone" : ""}`}
            role="tabpanel"
            aria-label={activeTour.label}
          >
            <div className="tour-visual">
              <div className={`tour-window${activeTour.phone ? " phone" : ""}`}>
                {!activeTour.phone && (
                  <div className="tour-window-bar">
                    <span />
                    <span />
                    <span />
                    <em>liveit / {activeTour.label}</em>
                  </div>
                )}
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
              <span className="tour-note">Screenshot from a sample workspace.</span>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section">
        <div className="landing-section-head">
          <span className="landing-kicker">A closer look</span>
          <h2>The details that make it readable.</h2>
          <p className="landing-lede">
            The interface is built from a few clear pieces: a focus map, a
           24-hour average, a visit timeline and a timer that can hold the phone.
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
              <h3>Four months, one green signal.</h3>
              <p>
                Each square is a day. Green is reserved for focus, so the rest
                of the interface can stay quiet. Open the year view, then click
                any day for its report.
              </p>
            </div>
          </article>

          <article className="bento-card">
            <div className="bento-ui bento-chart">
              <MiniBars />
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <Clock3 size={13} /> Average day
              </span>
              <h3>What a day actually contains.</h3>
              <p>
                Focus apps, other screen and off-screen time in one 24-hour
                shape, averaged over the days your phone was used.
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
              <h3>Every visit has a start and an end.</h3>
              <p>
                Pick a day, then read each recorded visit as a bar. Hover, focus
                or tap for the exact open and close times.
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
              <h3>The timer writes the lock.</h3>
              <p>
                While a block runs, apps outside your allowlist are sent home.
                The home screen, phone, keyboard and Settings stay reachable.
              </p>
            </div>
          </article>

          <article className="bento-card">
            <div className="bento-ui bento-phone-wrap">
              <div className="mini-phone" aria-hidden="true">
                <span className="mini-phone-notch" />
                <span className="mini-phone-title">today</span>
                <span className="mini-phone-bar">
                  <i style={{ width: "72%" }} />
                </span>
                <span className="mini-phone-row">
                  Apps <em>›</em>
                </span>
                <span className="mini-phone-row">
                  Focus <em>›</em>
                </span>
                <span className="mini-phone-row">
                  Settings <em>›</em>
                </span>
              </div>
            </div>
            <div className="bento-copy">
              <span className="bento-label">
                <Smartphone size={13} /> Android tracker
              </span>
              <h3>The phone does the counting.</h3>
              <p>
                A separate Android app records app time, opens, taps and reels,
                and runs the focus lock. It syncs to the backend you configure.
              </p>
            </div>
          </article>
        </RevealGroup>
      </section>

      <section className="landing-section" id="how">
        <div className="landing-section-head">
          <span className="landing-kicker">How it fits</span>
          <h2>One phone. One backend. One dashboard.</h2>
          <p className="landing-lede">
            The tracker records. The backend stores. The dashboard reads. Google
            is used for sign-in; the rest stays on the backend you run.
          </p>
        </div>

        <RevealGroup className="landing-flow">
          <div className="flow-node">
            <span className="flow-icon">
              <Smartphone size={18} />
            </span>
            <strong>Android tracker</strong>
            <p>App time, opens, touches, reels and focus mode.</p>
            <em>Usage access + Accessibility</em>
          </div>
          <span className="flow-arrow">
            <ArrowRight size={16} />
          </span>
          <div className="flow-node">
            <span className="flow-icon">
              <Database size={18} />
            </span>
            <strong>Your backend</strong>
            <p>FastAPI on FastAPI Cloud and Postgres on Neon.</p>
            <em>One workspace · always on</em>
          </div>
          <span className="flow-arrow">
            <ArrowRight size={16} />
          </span>
          <div className="flow-node">
            <span className="flow-icon">
              <LayoutDashboard size={18} />
            </span>
            <strong>Web dashboard</strong>
            <p>Heatmap, day report, activity, app analysis and focus.</p>
            <em>Gated by Google sign-in</em>
          </div>
        </RevealGroup>

        <div className="landing-flow-note">
          <ShieldCheck size={15} />
          <p>
            No ads or analytics. The Android sync and the
            browser extension both post to your hosted backend; phone app
            time and browser site time stay in separate records.
          </p>
        </div>
      </section>

      <section className="landing-section" id="privacy">
        <div className="landing-section-head">
          <span className="landing-kicker">Privacy</span>
          <h2>Your data stays on hardware you control.</h2>
          <p className="landing-lede">
            The tracker counts foreground time, opens, taps and short-video
            scrolls. It does not read screen contents, URLs or messages. Focus
            mode is an accessibility aid, not a kiosk.
          </p>
        </div>

        <dl className="landing-permissions">
          <div>
            <dt>Usage access</dt>
            <dd>App time and opens. Controlled from Android Settings.</dd>
          </div>
          <div>
            <dt>Accessibility</dt>
            <dd>Touch counts, reel estimates and the focus-mode app check.</dd>
          </div>
          <div>
            <dt>No screen content</dt>
            <dd>No URLs, keystrokes, camera, microphone or message contents.</dd>
          </div>
        </dl>
        <p className="landing-privacy-links">
          Read the <Link to="/privacy">privacy policy</Link>,{" "}
          <Link to="/cookies">cookie policy</Link> and{" "}
          <Link to="/data-deletion">data deletion</Link> pages.
        </p>
      </section>

      <section className="landing-section" id="faq">
        <div className="landing-section-head">
          <span className="landing-kicker">Questions</span>
          <h2>Details before you start.</h2>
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

      <section className="landing-final">
        <span className="landing-kicker">Get started</span>
        <h2>Keep a record of one week.</h2>
        <p>
          Run the backend, install the tracker, and look at the result. Sign-in
          is with Google.
        </p>
        <div className="landing-final-actions">
          {user ? (
            <a className="google-btn" href="/app">
              Open dashboard <ArrowRight size={16} />
            </a>
          ) : (
            <a className="google-btn" href="#join">
              Get started <ArrowRight size={16} />
            </a>
          )}
        </div>
        <p className="landing-final-note">
          Android 8.0 or later for tracking · any current browser for the
          dashboard
        </p>
      </section>

      <footer className="landing-footer">
        <span>Liveit</span>
        <nav className="landing-legal" aria-label="Legal">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/cookies">Cookies</Link>
          <Link to="/data-deletion">Data deletion</Link>
          <Link to="/accessibility">Accessibility</Link>
          <Link to="/contact">Contact</Link>
        </nav>
        <span>One workspace · local-first</span>
      </footer>
    </main>
  );
}
