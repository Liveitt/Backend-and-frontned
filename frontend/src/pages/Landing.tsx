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
  LockKeyhole,
  Smartphone,
  Timer,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useApi } from "../hooks";
import type { FocusLockResponse } from "../types";

const FAQ = [
  {
    q: "What exactly does Liveit track?",
    a: "On Android, Liveit records which apps are in the foreground, how long they are used, how often they are opened, touch counts and estimated reel scrolls. The browser extension records the active tab's hostname and time. It never records page content, full URLs, keystrokes, messages, the camera or the microphone.",
  },
  {
    q: "Does Liveit see my screen?",
    a: "No. The Android app uses Usage Access and Accessibility to see app names and foreground time — not what is on the screen. The browser extension only sees the active tab's hostname.",
  },
  {
    q: "Does it track which websites I visit?",
    a: "Yes, when you install the browser extension. It records the active site's hostname, minutes and visit count so your Browser page can show per-site history. Without the extension, laptop browsing is not tracked.",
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
    a: "Any modern browser for the dashboard, plus at least one tracker: the Android app (Android 8.0 or later) for phone usage and app blocking, or the browser extension for Chrome, Edge or Firefox on desktop. Focus mode on desktop requires the extension.",
  },
  {
    q: "How does focus mode work?",
    a: "Start a focus block and Liveit blocks apps and sites outside your allowlist. On Android, blocked apps are sent back to the home screen; in the browser, blocked sites are replaced with a focus screen. Phone essentials stay available, and you can stop the block at any time.",
  },
  {
    q: "How is focus time counted?",
    a: "Minutes spent in apps on your focus allowlist are counted as focus time, not as other screen time, so the same minute is never counted twice.",
  },
  {
    q: "How do I delete my data?",
    a: "Open the data deletion page or email the address listed there. You can also revoke individual devices in Settings. Deleting your account removes your usage history, profile and sign-in sessions.",
  },
];

const ERRORS: Record<string, string> = {
  not_allowed: "This Google account doesn’t have access. Try another account.",
  not_configured: "Sign-in is temporarily unavailable. Please try again later.",
  error: "We couldn’t complete sign-in. Please try again.",
  state: "Your sign-in session expired. Please try again.",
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
  phone?: boolean;
};

const TOUR: TourItem[] = [
  {
    id: "overview",
    label: "Overview",
    eyebrow: "Home",
    title: "Your month, at a glance.",
    description:
      "A calm home for your attention: a focus map, today's numbers and the apps behind them. Open any day to see the full story.",
    points: [
      "Four-month focus map with a full-year view",
      "Today's focus, screen time and top app",
      "One click to any day's report",
    ],
    image: "/tour-overview.png",
    alt: "Liveit Overview screen with the focus map, summary stats and app breakdown.",
  },
  {
    id: "your-day",
    label: "Average day",
    eyebrow: "Your typical day",
    title: "What your average day looks like.",
    description:
      "See how a typical day splits between focus, screen and off-screen time — plus your first open, last close and a forecast for tomorrow.",
    points: [
      "Average phone time and share of the day",
      "First open, last close, visits and apps per day",
      "A 24-hour view with plain-language insights",
    ],
    image: "/tour-your-day.png",
    alt: "Liveit Avg usage screen with the average day summary, forecast and 24-hour wheel.",
  },
  {
    id: "activity",
    label: "Activity",
    eyebrow: "Every app",
    title: "Every app, without the guesswork.",
    description:
      "Today's app table with time, opens, taps and reels, followed by the patterns that matter across the week or month.",
    points: [
      "Today's usage with focus apps highlighted",
      "Your most-used app for the week or month",
      "Visit timeline and category totals",
    ],
    image: "/tour-activity.png",
    alt: "Liveit Activity screen with the usage table and overall analysis.",
  },
  {
    id: "app",
    label: "App analysis",
    eyebrow: "One app at a time",
    title: "Zoom into a single app.",
    description:
      "See when an app opens and closes, how your visits are changing and which hours it takes from you.",
    points: [
      "Daily average with a period trend",
      "Exact open and close times for each visit",
      "Hourly, weekday and visit-length charts",
    ],
    image: "/tour-app.png",
    alt: "Liveit app analysis screen with the hero, numbers and open-close timeline.",
  },
  {
    id: "browser",
    label: "Browser",
    eyebrow: "Laptop attention",
    title: "Your laptop attention, by site.",
    description:
      "The Liveit extension records active-tab time and visits by hostname, so laptop focus is as clear as phone focus.",
    points: [
      "Chrome, Edge and Firefox",
      "Hostnames only — no URLs or page content",
      "Tracked separately from phone app time",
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
      "Choose a method, start a block, and let Liveit keep distracting apps and sites out of the way while you work.",
    points: [
      "Pomodoro, 52/17, deep work and sprint",
      "Completed blocks are logged automatically",
      "Works with the Android app and browser extension",
    ],
    image: "/tour-focus.png",
    alt: "Liveit Focus screen with the timer ring and focus methods.",
  },
  {
    id: "phone",
    label: "On a phone",
    eyebrow: "Anywhere",
    title: "Your dashboard, anywhere.",
    description:
      "The same workspace on any modern phone browser. The Android app handles tracking and focus enforcement in the background.",
    points: [
      "Responsive dashboard on any current browser",
      "Android app records app time and reels",
      "Everything syncs to your private account",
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
  const lock = useApi<FocusLockResponse>(user ? "/focus/lock" : null);
  const focusActive = Boolean(lock.data?.active);
  const [config, setConfig] = useState<{ google: boolean } | null>(null);
  const [tour, setTour] = useState("overview");
  const [isScrolled, setIsScrolled] = useState(false);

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
  
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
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

  const message = authError
    ? failedRedirect
      ? "Sign-in is temporarily unavailable. Please try again in a moment."
      : ERRORS[authError] ??
        "We couldn't complete sign-in. Please try again."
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
        </nav>
        <div className="landing-nav-right">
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
        <span className="eyebrow">Take back your time</span>
        <h1>
          Know where your
          <br />
          <em>attention goes.</em>
        </h1>
        <p className="landing-sub">
          A private dashboard that shows exactly how you spend your time on phone and browser — 
          then helps you focus on what actually matters. No judgment. Just clarity.
        </p>
        
        <div className="landing-benefits">
          <div className="benefit-item">
            <Check size={18} />
            <span>Track time automatically</span>
          </div>
          <div className="benefit-item">
            <Check size={18} />
            <span>Visual focus heatmap</span>
          </div>
          <div className="benefit-item">
            <Check size={18} />
            <span>Block distractions</span>
          </div>
          <div className="benefit-item">
            <Check size={18} />
            <span>100% private data</span>
          </div>
        </div>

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
                <a className="google-btn google-btn-large" href="/api/auth/google/login">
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
          By continuing, you agree to our <Link to="/terms">Terms</Link> and{" "}
          <Link to="/privacy">Privacy Policy</Link>.
        </p>

        {message && (
          <p className="landing-alert" role="status">
            {message}
          </p>
        )}
      </section>
      
      <section className="landing-trust">
        <p className="trust-label">Trusted by people who value their time</p>
        <div className="trust-stats">
          <div className="trust-stat">
            <strong>100%</strong>
            <span>Private</span>
          </div>
          <div className="trust-stat">
            <strong>0</strong>
            <span>Ads</span>
          </div>
          <div className="trust-stat">
            <strong>Free</strong>
            <span>Forever</span>
          </div>
        </div>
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
        Dashboard preview with sample data. Your own workspace starts empty and
        fills as you track.
      </p>

      <section className="landing-section" id="features">
        <div className="landing-section-head">
          <span className="landing-kicker">Built for clarity</span>
          <h2>Everything you need to understand your attention.</h2>
          <p className="landing-lede">
            From a daily overview to the detail behind a single app, Liveit
            turns raw activity into decisions you can act on — without adding
            more noise to your day.
          </p>
        </div>

        <div className="landing-features">
          <div className="feature-group">
            <div className="feature-group-head">
              <span>01</span>
              <h3>Understand</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><CalendarDays size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Focus map</strong><em>Daily view</em></div>
                  <p>A four-month view of your focus, with the full year one click away.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><ActivityIcon size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Activity &amp; insights</strong><em>Patterns</em></div>
                  <p>Every app, open, tap and reel — then the week-over-week changes that matter.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Clock3 size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Average day</strong><em>Trends</em></div>
                  <p>Your typical day in one view, from first unlock to last close.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <span>02</span>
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
                  <div className="feature-title"><strong>App &amp; site blocking</strong><em>Focus</em></div>
                  <p>When a focus block runs, distracting apps and sites step aside until you're done.</p>
                </div>
              </div>
              <div className="feature-item">
                <span className="feature-icon"><Check size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Your allowlist</strong><em>Control</em></div>
                  <p>Keep the tools you need — maps, notes, music — available during focus.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="feature-group">
            <div className="feature-group-head">
              <span>03</span>
              <h3>Connect</h3>
            </div>
            <div className="feature-list">
              <div className="feature-item">
                <span className="feature-icon"><Smartphone size={14} /></span>
                <div className="feature-copy">
                  <div className="feature-title"><strong>Android tracker</strong><em>Mobile</em></div>
                  <p>Accurate app time, opens, taps, reels and focus enforcement, all on-device.</p>
                </div>
              </div>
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
            </div>
          </div>
        </div>

        <p className="landing-feature-note">
          Liveit starts empty. Connect a tracker and your own numbers appear —
          no sample rows, no ads, no data sharing.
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
                Each square is a day, and green is focus. Zoom out to four
                months or the full year, then open any day to see where it went.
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
              <h3>Your average day, in one view.</h3>
              <p>
                Focus, other screen and off-screen time in a single 24-hour
                shape, averaged across the days you actually used your phone.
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
                late-night scrolls and the hours that disappear.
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
                While a block runs, distracting apps and sites stay blocked
                until the timer ends. Essentials stay reachable.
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
              <h3>Your phone, quietly measured.</h3>
              <p>
                The Android app records app time, opens, taps and reels
                on-device, and enforces your focus sessions in the background.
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
            <dt>App time</dt>
            <dd>Foreground app, opens, taps and reel estimates, read from Android usage and accessibility events.</dd>
          </div>
          <div>
            <dt>Browser time</dt>
            <dd>Active tab hostnames and minutes only. Never full URLs, page content, keystrokes or passwords.</dd>
          </div>
          <div>
            <dt>Your account, isolated</dt>
            <dd>Per-account data isolation, hashed device tokens and HTTPS in transit. Only you can read your history.</dd>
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
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/cookies">Cookies</Link>
          <Link to="/data-deletion">Data deletion</Link>
          <Link to="/accessibility">Accessibility</Link>
          <Link to="/contact">Contact</Link>
        </nav>
        <span>Private by design · No ads</span>
      </footer>
    </main>
  );
}
