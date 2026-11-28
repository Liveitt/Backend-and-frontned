import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Clock3,
  Flame,
  Globe2,
  Moon,
  MousePointerClick,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Link } from "react-router-dom";
import { AppIcon } from "../components/AppIcon";
import { CountUp } from "../components/CountUp";
import { Heatmap } from "../components/Heatmap";
import { PatternPanel } from "../components/PatternPanel";
import { Ring } from "../components/Ring";
import {
  DEMO_ACTIVITY_APPS,
  DEMO_BROWSER_SITES,
  DEMO_HEATMAP,
  DEMO_INSIGHTS,
  DEMO_PATTERNS,
  DEMO_TODAY,
} from "../demoData";
import type { InsightApp, InsightDay, InsightNote } from "../types";
import { formatMinutes, formatNumber, shortDate } from "../utils";

const axisTick = { fill: "#938a7d", fontSize: 10.5 };

const TABS = [
  { id: "overview", label: "Overview", icon: Sparkles },
  { id: "insights", label: "Insights", icon: Target },
  { id: "activity", label: "Activity", icon: CalendarDays },
  { id: "browser", label: "Browser", icon: Globe2 },
] as const;

type DemoTab = (typeof TABS)[number]["id"];

function signedMinutes(value: number): string {
  if (value === 0) return "no change";
  return `${value > 0 ? "+" : "-"}${formatMinutes(Math.abs(value))}`;
}

function DeltaChip({
  pct,
  goodDirection,
}: {
  pct: number | null;
  goodDirection: "up" | "down";
}) {
  if (pct === null) return <span className="insight-delta new">new</span>;
  if (pct === 0) return <span className="insight-delta flat">flat</span>;
  const up = pct > 0;
  const good = goodDirection === "up" ? up : !up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`insight-delta ${good ? "good" : "bad"}`}>
      <Icon size={12} aria-hidden="true" />
      {up ? "+" : ""}
      {pct}%
    </span>
  );
}

function DemoCompare({
  icon,
  label,
  value,
  pct,
  foot,
  goodDirection = "down",
}: {
  icon: ReactNode;
  label: string;
  value: string;
  pct: number | null;
  foot: string;
  goodDirection?: "up" | "down";
}) {
  return (
    <div className="insight-compare">
      <span className="insight-compare-label">
        {icon} {label}
      </span>
      <strong>{value}</strong>
      <div className="insight-compare-foot">
        <DeltaChip pct={pct} goodDirection={goodDirection} />
        <em>{foot}</em>
      </div>
    </div>
  );
}

function DemoNoteIcon({ kind }: { kind: InsightNote["kind"] }) {
  if (kind === "win") return <Trophy size={14} />;
  if (kind === "warning") return <AlertTriangle size={14} />;
  return <Sparkles size={14} />;
}

function DemoTip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as InsightDay | undefined;
  if (!point) return null;
  return (
    <div className="chart-tip">
      <strong>
        {point.label} <span className="tip-muted">vs {point.previous_label}</span>
      </strong>
      <span>
        <i style={{ background: "#e9e3d9" }} /> {formatMinutes(point.phone)} phone
      </span>
      <span>
        <i style={{ background: "#30d158" }} /> {formatMinutes(point.focus)} focus
      </span>
      <span>
        <i style={{ background: "#7a7266" }} />{" "}
        {formatMinutes(point.previous_phone)} previous
      </span>
    </div>
  );
}

function DemoAppRow({ app }: { app: InsightApp }) {
  return (
    <div className="insight-app-row demo-app-row">
      <AppIcon pkg={app.package} size={32} />
      <div className="insight-app-main">
        <strong>{app.app_name}</strong>
        <span>
          {app.category} · {formatMinutes(app.minutes)} this period
        </span>
      </div>
      <div className="insight-app-figures">
        <strong
          className={
            app.delta_minutes > 0 ? "bad" : app.delta_minutes < 0 ? "good" : ""
          }
        >
          {signedMinutes(app.delta_minutes)}
        </strong>
        <span>
          {app.delta_pct !== null
            ? `${app.delta_pct > 0 ? "+" : ""}${app.delta_pct}%`
            : "new"}
        </span>
      </div>
    </div>
  );
}

function DemoOverview() {
  const topApps = [...DEMO_INSIGHTS.apps]
    .sort((left, right) => right.minutes - left.minutes)
    .slice(0, 5);
  const maxApp = Math.max(...DEMO_INSIGHTS.apps.map((app) => app.minutes), 1);
  const dailyAvgFocus = Math.round(
    DEMO_INSIGHTS.summary.focus_minutes / DEMO_INSIGHTS.days,
  );

  return (
    <div className="home-stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Focus map</h2>
            <p className="card-sub">
              Last 4 months · one square = one day
            </p>
          </div>
          <span className="heatmap-hint">
            <span className="legend-swatch" style={{ background: "#0a2313" }} />{" "}
            quiet
            <span className="legend-swatch" style={{ background: "#30d158" }} />{" "}
            deep
          </span>
        </div>
        <Heatmap data={DEMO_HEATMAP} noun="focus" remainder="" />
      </section>

      <div className="home-stats">
        <div className="home-stat">
          <Target size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Focus average</span>
          <strong>{formatMinutes(dailyAvgFocus)}</strong>
          <em>per calendar day</em>
        </div>
        <div className="home-stat">
          <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Most used app</span>
          <strong>{DEMO_INSIGHTS.apps[0]?.app_name}</strong>
          <em>{formatMinutes(DEMO_INSIGHTS.apps[0]?.daily_avg_minutes ?? 0)} per day</em>
        </div>
        <div className="home-stat">
          <Sparkles size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Focus this week</span>
          <strong>{formatMinutes(DEMO_INSIGHTS.summary.focus_minutes)}</strong>
          <em>deep work</em>
        </div>
        <div className="home-stat">
          <MousePointerClick size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Opens</span>
          <strong>{formatNumber(DEMO_INSIGHTS.summary.opens)}</strong>
          <em>in this period</em>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Where the time went</h2>
            <p className="card-sub">Top apps · last 7 days</p>
          </div>
          <Link to="/app" className="btn">
            Full app
            <ArrowRight size={14} />
          </Link>
        </div>
        <ul className="usage-list usage-list-wide">
          {topApps.map((app) => (
            <li className="usage-item" key={app.package}>
              <AppIcon pkg={app.package} size={36} />
              <div className="usage-main">
                <div className="usage-top">
                  <span className="usage-name">{app.app_name}</span>
                  <span className="usage-time">
                    {formatMinutes(app.daily_avg_minutes)}/day
                  </span>
                </div>
                <div className="usage-bar usage-bar-lg">
                  <span style={{ transform: `scaleX(${app.minutes / maxApp})` }} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function DemoInsights() {
  const { summary, daily, categories } = DEMO_INSIGHTS;
  const scoreCopy =
    summary.score >= 75
      ? "Balanced and intentional."
      : summary.score >= 50
        ? "Steady, with room to tighten."
        : "A week to reset and protect your attention.";
  const ratioDelta = summary.focus_ratio_pct - summary.previous_focus_ratio_pct;
  const ratioCopy =
    ratioDelta === 0
      ? `Focus is ${summary.focus_ratio_pct}% of screen time, the same share as last period.`
      : `Focus is ${summary.focus_ratio_pct}% of screen time, ${
          ratioDelta > 0 ? "up" : "down"
        } from ${summary.previous_focus_ratio_pct}% last period.`;

  return (
    <div className="home-stack">
      <section className="card insight-hero">
        <div className="insight-score">
          <Ring value={summary.score} max={100} size={150} stroke={9}>
            <span className="insight-score-value">
              <CountUp value={summary.score} />
              <small>/100</small>
            </span>
            <span className="insight-score-label">focus score</span>
          </Ring>
          <div className="insight-score-copy">
            <span className="eyebrow">This period</span>
            <h2>{scoreCopy}</h2>
            <p>
              {summary.score_delta} points better than the previous{" "}
              {DEMO_INSIGHTS.days} days.
            </p>
            <p>{ratioCopy}</p>
          </div>
        </div>

        <div className="insight-compare-grid">
          <DemoCompare
            icon={<Clock3 size={12} />}
            label="Phone time"
            value={formatMinutes(summary.phone_minutes)}
            pct={summary.phone_delta_pct}
            foot={`vs ${formatMinutes(summary.previous_phone_minutes)}`}
          />
          <DemoCompare
            icon={<Target size={12} />}
            label="Focus time"
            value={formatMinutes(summary.focus_minutes)}
            pct={summary.focus_delta_pct}
            foot={`vs ${formatMinutes(summary.previous_focus_minutes)}`}
            goodDirection="up"
          />
          <DemoCompare
            icon={<Flame size={12} />}
            label="Reels"
            value={formatNumber(summary.reels)}
            pct={summary.reels_delta_pct}
            foot={`vs ${formatNumber(summary.previous_reels)}`}
          />
          <DemoCompare
            icon={<MousePointerClick size={12} />}
            label="Opens"
            value={formatNumber(summary.opens)}
            pct={summary.opens_delta_pct}
            foot={`vs ${formatNumber(summary.previous_opens)}`}
          />
          <DemoCompare
            icon={<CalendarDays size={12} />}
            label="Other screen"
            value={formatMinutes(summary.screen_minutes)}
            pct={summary.screen_delta_pct}
            foot={`vs ${formatMinutes(summary.previous_screen_minutes)}`}
          />
          <DemoCompare
            icon={<Moon size={12} />}
            label="After 10pm"
            value={formatMinutes(summary.late_night_minutes)}
            pct={summary.late_night_delta_pct}
            foot={`${summary.late_night_nights} nights`}
          />
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">What stands out</h2>
            <p className="card-sub">
              Plain-language signals from this sample week
            </p>
          </div>
        </div>
        <ul className="insight-notes">
          {DEMO_INSIGHTS.insights.map((note) => (
            <li className={`insight-note ${note.kind}`} key={note.title}>
              <span className="insight-note-icon">
                <DemoNoteIcon kind={note.kind} />
              </span>
              <div>
                <strong>{note.title}</strong>
                <p>{note.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <PatternPanel
          patterns={DEMO_PATTERNS}
          title="The shape of the week"
          subtitle="Weekday and hour rhythm behind the headline numbers"
        />
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Day by day</h2>
            <p className="card-sub">
              Phone time this period against the previous week
            </p>
          </div>
          <span className="insight-legend">
            <i className="insight-swatch current" /> this period
            <i className="insight-swatch previous" /> previous
          </span>
        </div>
        <div className="insight-chart" role="img" aria-label="Demo daily phone time chart">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart
              data={daily}
              margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#2a261f"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                minTickGap={14}
              />
              <YAxis
                tick={axisTick}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => `${Math.round(Number(value) / 60)}h`}
              />
              <Tooltip content={<DemoTip />} cursor={{ fill: "#24211c" }} />
              <Bar
                dataKey="phone"
                name="This period"
                fill="#e9e3d9"
                radius={[3, 3, 0, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="previous_phone"
                name="Previous"
                stroke="#7a7266"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="insight-grid">
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Where the change came from</h2>
              <p className="card-sub">Biggest app swings vs last period</p>
            </div>
          </div>
          <ul className="insight-app-list">
            {DEMO_INSIGHTS.apps.slice(0, 5).map((app) => (
              <li key={app.package}>
                <DemoAppRow app={app} />
              </li>
            ))}
          </ul>
          <div className="insight-category-strip">
            <span className="insight-category-label">Category shift</span>
            {categories.slice(0, 4).map((category) => (
              <span
                className={`insight-category-chip ${
                  category.delta_minutes > 0
                    ? "bad"
                    : category.delta_minutes < 0
                      ? "good"
                      : ""
                }`}
                key={category.category}
              >
                {category.category}
                <em>{signedMinutes(category.delta_minutes)}</em>
              </span>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Habit signals</h2>
              <p className="card-sub">Streaks and the edges of the day</p>
            </div>
          </div>
          <div className="insight-habits demo-habits">
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Flame size={15} />
              </span>
              <strong>{DEMO_INSIGHTS.habits.current_focus_streak} days</strong>
              <span>focus streak</span>
              <em>best {DEMO_INSIGHTS.habits.longest_focus_streak} days</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Target size={15} />
              </span>
              <strong>
                {DEMO_INSIGHTS.habits.under_budget_days}/{DEMO_INSIGHTS.days}
              </strong>
              <span>days under budget</span>
              <em>{formatMinutes(DEMO_INSIGHTS.habits.screen_budget)} daily</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Clock3 size={15} />
              </span>
              <strong>
                {DEMO_INSIGHTS.habits.avg_first_open} –{" "}
                {DEMO_INSIGHTS.habits.avg_last_close}
              </strong>
              <span>first and last open</span>
              <em>{DEMO_INSIGHTS.habits.current_budget_streak} day budget streak</em>
            </div>
            <div className="insight-habit">
              <span className="insight-habit-icon">
                <Moon size={15} />
              </span>
              <strong>{formatMinutes(summary.late_night_minutes)}</strong>
              <span>after 10pm</span>
              <em>{summary.late_night_nights} nights</em>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function DemoActivity() {
  const totalMinutes = DEMO_ACTIVITY_APPS.reduce(
    (sum, app) => sum + app.minutes,
    0,
  );
  const focusMinutes = DEMO_ACTIVITY_APPS.reduce(
    (sum, app) => sum + (app.focus ? app.minutes : 0),
    0,
  );
  const opens = DEMO_ACTIVITY_APPS.reduce((sum, app) => sum + app.opens, 0);
  const reels = DEMO_ACTIVITY_APPS.reduce((sum, app) => sum + app.reels, 0);
  const maxMinutes = Math.max(...DEMO_ACTIVITY_APPS.map((app) => app.minutes));

  return (
    <div className="home-stack">
      <div className="home-stats">
        <div className="home-stat">
          <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Phone today</span>
          <strong>{formatMinutes(totalMinutes)}</strong>
          <em>foreground time</em>
        </div>
        <div className="home-stat">
          <Target size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Focus apps</span>
          <strong>{formatMinutes(focusMinutes)}</strong>
          <em>productive time</em>
        </div>
        <div className="home-stat">
          <MousePointerClick size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Opens</span>
          <strong>{opens}</strong>
          <em>app launches</em>
        </div>
        <div className="home-stat">
          <Flame size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Reels</span>
          <strong>{reels}</strong>
          <em>short videos</em>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Today&apos;s usage</h2>
            <p className="card-sub">
              App time, opens, taps and reels · sample day
            </p>
          </div>
          <span className="badge">{DEMO_ACTIVITY_APPS.length} apps</span>
        </div>
        <div className="table-wrap">
          <table className="usage-table">
            <thead>
              <tr>
                <th>App</th>
                <th>Time</th>
                <th>Opens</th>
                <th>Clicks</th>
                <th>Reels</th>
                <th>Avg session</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_ACTIVITY_APPS.map((app) => (
                <tr key={app.package}>
                  <td>
                    <div className="usage-item">
                      <AppIcon pkg={app.package} size={30} />
                      <div className="usage-main">
                        <div className="usage-top">
                          <span className="usage-name">{app.app_name}</span>
                          {app.focus && <span className="badge">focus</span>}
                        </div>
                        <div className="usage-bar">
                          <span
                            style={{ transform: `scaleX(${app.minutes / maxMinutes})` }}
                          />
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>{formatMinutes(app.minutes)}</td>
                  <td>{app.opens}</td>
                  <td>{formatNumber(app.touches)}</td>
                  <td>{app.reels || "—"}</td>
                  <td>{formatMinutes(Math.round(app.minutes / app.opens))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">A normal day in this demo</h2>
            <p className="card-sub">
              Sample workspace · the real app builds this from your tracker
            </p>
          </div>
        </div>
        <p className="empty-note demo-note">
          Instagram leads with {formatMinutes(DEMO_ACTIVITY_APPS[0].minutes)}, but
          GitHub and Chrome still contribute {formatMinutes(focusMinutes)} of
          focus. The app screen turns this into a per-app timeline, weekday
          rhythm and session-length chart.
        </p>
      </section>
    </div>
  );
}

function DemoBrowser() {
  const total = DEMO_BROWSER_SITES.reduce((sum, site) => sum + site.minutes, 0);
  const visits = DEMO_BROWSER_SITES.reduce((sum, site) => sum + site.opens, 0);
  const top = DEMO_BROWSER_SITES[0];
  const max = Math.max(...DEMO_BROWSER_SITES.map((site) => site.minutes));

  return (
    <div className="home-stack">
      <div className="home-stats">
        <div className="home-stat">
          <Globe2 size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Browser time</span>
          <strong>{formatMinutes(total)}</strong>
          <em>active tabs</em>
        </div>
        <div className="home-stat">
          <MousePointerClick size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Visits</span>
          <strong>{formatNumber(visits)}</strong>
          <em>site opens</em>
        </div>
        <div className="home-stat">
          <Clock3 size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Top site</span>
          <strong>{top.label}</strong>
          <em>{formatMinutes(top.minutes)} total</em>
        </div>
        <div className="home-stat">
          <Sparkles size={13} className="home-stat-icon" aria-hidden="true" />
          <span>Sites</span>
          <strong>{DEMO_BROWSER_SITES.length}</strong>
          <em>hostnames only</em>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Browser analysis</h2>
            <p className="card-sub">
              Laptop time by domain · hostnames only, never page content
            </p>
          </div>
          <span className="badge">last 7 days</span>
        </div>
        <ul className="usage-list usage-list-wide">
          {DEMO_BROWSER_SITES.map((site) => (
            <li className="usage-item" key={site.domain}>
              <span className="demo-site-icon">
                <Globe2 size={16} />
              </span>
              <div className="usage-main">
                <div className="usage-top">
                  <span className="usage-name">{site.label}</span>
                  <span className="usage-time">
                    {formatMinutes(site.minutes)} · {site.opens} visits
                  </span>
                </div>
                <div className="usage-bar usage-bar-lg">
                  <span style={{ transform: `scaleX(${site.minutes / max})` }} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Work vs everything else</h2>
            <p className="card-sub">
              The extension separates laptop attention from phone attention
            </p>
          </div>
        </div>
        <p className="empty-note demo-note">
          Work and learning sites take 75% of browser time in this sample. Add
          the Chrome/Edge or Firefox extension and this page fills with your own
          domains; the phone stays completely separate.
        </p>
      </section>
    </div>
  );
}

export function DemoPage() {
  const [tab, setTab] = useState<DemoTab>("overview");
  const dateLabel = DEMO_TODAY.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <main className="demo-page">
      <header className="demo-nav">
        <Link to="/" className="landing-brand">
          <span className="brand-mark">
            <span className="brand-pulse" />
          </span>
          <span className="brand-word">
            liveit<span className="brand-dot">.</span>
          </span>
        </Link>
        <span className="demo-pill">Live demo</span>
        <div className="demo-nav-actions">
          <Link to="/" className="landing-nav-link">
            Back to site
          </Link>
          <a className="google-btn demo-signin" href="/#join">
            Start with Google
            <ArrowRight size={15} />
          </a>
        </div>
      </header>

      <div className="demo-shell">
        <section className="demo-hero">
          <span className="eyebrow">Sample workspace · read-only</span>
          <h1>
            See how Liveit
            <br />
            <em>turns usage into insight.</em>
          </h1>
          <p>
            This demo is filled with example phone and laptop usage — no sign-in,
            no account, no data saved. Switch screens below to explore the same
            analysis your own tracker fills in.
          </p>
        </section>

        <div className="demo-meta">
          <span>{dateLabel}</span>
          <span className="demo-meta-dot" />
          <span>7 sample days</span>
          <span className="demo-meta-dot" />
          <span>Phone + browser</span>
        </div>

        <div className="demo-tabs" role="tablist" aria-label="Demo screens">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`demo-tab${tab === id ? " active" : ""}`}
              onClick={() => setTab(id)}
            >
              <Icon size={15} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        <div className="demo-content">
          {tab === "overview" && <DemoOverview />}
          {tab === "insights" && <DemoInsights />}
          {tab === "activity" && <DemoActivity />}
          {tab === "browser" && <DemoBrowser />}
        </div>

        <section className="demo-cta">
          <div>
            <span className="eyebrow">Make it yours</span>
            <h2>Connect your phone and browser.</h2>
            <p>
              The demo is static. Sign in with Google to create a private
              workspace, then install the Android tracker and browser extension
              to fill the same screens with your own days.
            </p>
          </div>
          <div className="demo-cta-actions">
            <a className="google-btn" href="/#join">
              Start with Google
              <ArrowRight size={15} />
            </a>
            <Link to="/" className="btn">
              Back to site
            </Link>
          </div>
        </section>

        <p className="demo-footnote">
          Sample data only · {shortDate(DEMO_INSIGHTS.start)} –{" "}
          {shortDate(DEMO_INSIGHTS.end)} · no account is created by visiting this
          page.
        </p>
      </div>
    </main>
  );
}
