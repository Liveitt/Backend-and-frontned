import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { Download, Globe2, Heart, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { FeedbackForm } from "../components/Feedback";
import { DonateLink } from "../components/DonateLink";
import { hasDonated, markDonated } from "../donate";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api, downloadExport } from "../api";
import { refreshExtensionFocus } from "../extension";
import type { FocusLockResponse, ProfileResponse } from "../types";

export function SettingsPage() {
  const { data, error, reload } = useApi<ProfileResponse>("/profile");
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const { user, logout, clearSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [donated, setDonated] = useState(() => hasDonated());
  const noteDonation = () => {
    markDonated();
    setDonated(true);
  };
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [signingOut, setSigningOut] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [allowedDomains, setAllowedDomains] = useState<string[]>([]);
  const [domainDraft, setDomainDraft] = useState("");
  const allowQueue = useRef<Promise<unknown>>(Promise.resolve());
  const lastSavedDomains = useRef<string[]>([]);
  const domainSaveSeq = useRef(0);
  // Editable goal fields are hydrated once. Reloading the profile after an
  // unrelated toggle used to overwrite whatever the user was still editing.
  const hydratedSettings = useRef(false);
  // The allowlist is edited locally as chips and saved through a queue.
  // Re-hydrating it on every profile response let a slow reload overwrite a
  // domain the person had just added while its PATCH was still in flight.
  const hydratedDomains = useRef(false);
  const [goals, setGoals] = useState({
    // Kept as raw strings so the fields are actually editable: clamping
    // to min 30 on every keystroke made backspace snap back and turned
    // "4" into "304" when replacing 150.
    focus: "150",
    budget: "240",
    lateStart: 22,
    lateEnd: 6,
    weekStart: 0,
  });
  const [savingGoals, setSavingGoals] = useState(false);
  const [exporting, setExporting] = useState(false);

  const focusActive = Boolean(lock.data?.active);

  useEffect(() => {
    const timer = window.setInterval(() => lock.reload(), 30_000);
    const onChange = () => lock.reload();
    window.addEventListener("liveit:focus-lock-changed", onChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("liveit:focus-lock-changed", onChange);
    };
  }, [lock.reload]);

  useEffect(() => {
    if (!data) return;
    if (!hydratedDomains.current) {
      hydratedDomains.current = true;
      const initial = data.focus_allowed_domains ?? [];
      lastSavedDomains.current = initial;
      setAllowedDomains(initial);
    }
    if (!hydratedSettings.current) {
      hydratedSettings.current = true;
      setGoals({
        focus: String(data.daily_focus_goal),
        budget: String(data.screen_budget),
        lateStart: data.late_night_start ?? 22,
        lateEnd: data.late_night_end ?? 6,
        weekStart: data.week_start ?? 0,
      });
    }
  }, [data]);

  const saveGoals = async () => {
    setSavingGoals(true);
    const nextFocus = Math.min(720, Math.max(30, Number(goals.focus) || 30));
    const nextBudget = Math.min(1440, Math.max(30, Number(goals.budget) || 30));
    try {
      await api("/profile", {
        method: "PATCH",
        body: JSON.stringify({
          // Coerce here as well: the API accepts 30-720 / 30-1440 and a
          // raw half-typed value used to fail with a generic error.
          daily_focus_goal: nextFocus,
          screen_budget: nextBudget,
          late_night_start: goals.lateStart,
          late_night_end: goals.lateEnd,
          week_start: goals.weekStart,
        }),
      });
      setGoals((value) => ({
        ...value,
        focus: String(nextFocus),
        budget: String(nextBudget),
      }));
      toast("Goals and rhythm preferences saved");
      reload();
    } catch {
      toast("Could not save goals");
    } finally {
      setSavingGoals(false);
    }
  };

  const exportData = async () => {
    setExporting(true);
    try {
      await downloadExport(365);
      toast("Export downloaded");
    } catch {
      toast("Could not export data");
    } finally {
      setExporting(false);
    }
  };

  const handleSignOut = async () => {
    if (focusActive) {
      toast("Focus mode is active. Finish it before signing out.");
      return;
    }
    setSigningOut(true);
    try {
      await logout();
      navigate("/", { replace: true });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "Could not sign out");
    } finally {
      setSigningOut(false);
    }
  };

  const handleSignOutAll = async () => {
    if (focusActive) {
      toast("Focus mode is active. Finish it before signing out.");
      return;
    }
    if (
      !window.confirm(
        "Sign out everywhere and revoke every device token? Every browser stops syncing until you sign in again and reconnect the extension.",
      )
    ) {
      return;
    }
    setSigningOutAll(true);
    try {
      await api("/auth/logout-all", { method: "POST" });
      // The server already deleted every session, revoked every device token
      // and cleared the session cookie; clear local auth, caches and extension
      // state directly without a redundant /auth/logout request.
      await clearSession();
      navigate("/", { replace: true });
    } catch (cause) {
      toast(
        cause instanceof Error
          ? cause.message
          : "Could not sign out everywhere",
      );
    } finally {
      setSigningOutAll(false);
    }
  };

  const normalizeDomain = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split("/")[0]
      .split("?")[0]
      .split("#")[0]
      .split(":")[0]
      .replace(/^www\./, "")
      .replace(/\.$/, "");

  const saveDomains = (next: string[]) => {
    const seq = ++domainSaveSeq.current;
    setAllowedDomains(next);
    allowQueue.current = allowQueue.current
      .catch(() => undefined)
      .then(() =>
        api<ProfileResponse>("/profile", {
          method: "PATCH",
          body: JSON.stringify({ focus_allowed_domains: next }),
        }),
      )
      .then((updated) => {
        const confirmed = updated.focus_allowed_domains ?? [];
        lastSavedDomains.current = confirmed;
        if (seq === domainSaveSeq.current) {
          setAllowedDomains(confirmed);
        }
        refreshExtensionFocus();
        window.dispatchEvent(new Event("liveit:focus-lock-changed"));
        reload();
      })
      .catch(() => {
        toast("Could not update focus sites");
        if (seq === domainSaveSeq.current) {
          setAllowedDomains(lastSavedDomains.current);
        }
        reload();
      });
  };

  const addDomain = (event: FormEvent) => {
    event.preventDefault();
    const domain = normalizeDomain(domainDraft);
    if (!domain) return;
    if (allowedDomains.length >= 200) {
      toast("You can exempt up to 200 sites");
      return;
    }
    // Mirror backend/app/routers/profile.py (DOMAIN_PATTERN + 180-char cap) so
    // the UI never displays a chip the server will silently discard.
    const valid =
      domain === "localhost" ||
      (domain.length <= 180 &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(
          domain,
        ));
    if (!valid || allowedDomains.includes(domain)) {
      toast("Enter a valid site like github.com");
      return;
    }
    saveDomains([...allowedDomains, domain]);
    setDomainDraft("");
  };

  const removeDomain = (domain: string) => {
    saveDomains(allowedDomains.filter((item) => item !== domain));
  };

  if (error && !data) {
    return <ErrorState message={error} onRetry={reload} />;
  }
  if (!data) {
    return <PageSkeleton />;
  }

  return (
    <motion.main
      className="page"
    >
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        subtitle="Which sites survive focus mode and the account it belongs to."
      />

      <div className="settings-stack">
        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Account</h2>
              <p className="card-sub">Signed in with Google</p>
            </div>
          </div>
          <div className="account-row">
            <span className="account-avatar" aria-hidden="true">
              {user?.picture && !avatarFailed ? (
                <img
                  src={user.picture}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                (user?.name?.[0]?.toUpperCase() ?? "?")
              )}
            </span>
            <div className="account-copy">
              <strong>{user?.name ?? "Your account"}</strong>
              <span>{user?.email ?? ""}</span>
            </div>
            <div className="account-actions">
              <button
                type="button"
                className="btn"
                onClick={handleSignOut}
                disabled={signingOut || signingOutAll || focusActive}
                title={
                  focusActive
                    ? "Focus mode is active. Finish it in Focus to sign out."
                    : undefined
                }
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleSignOutAll}
                disabled={signingOut || signingOutAll || focusActive}
                title="Revoke every browser session and device token for this account"
              >
                {signingOutAll ? "Signing out…" : "Sign out everywhere"}
              </button>
            </div>
          </div>
          {focusActive && (
            <p className="account-focus-note">
              Focus mode is on, so signing out is locked.{" "}
              <Link to="/app/focus">Finish focus</Link> to sign out.
            </p>
          )}
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Goals & rhythm</h2>
              <p className="card-sub">
                Targets that shape Home, Browser and Focus.
              </p>
            </div>
          </div>
          <div className="settings-goal-grid">
            <label>
              <span>Daily focus goal</span>
              <div className="settings-number">
                <input
                  type="number"
                  min={30}
                  max={720}
                  value={goals.focus}
                  inputMode="numeric"
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      focus: event.target.value
                        .replace(/[^0-9]/g, "")
                        .slice(0, 4),
                    }))
                  }
                  onBlur={() =>
                    setGoals((value) => ({
                      ...value,
                      focus: String(
                        Math.min(720, Math.max(30, Number(value.focus) || 30)),
                      ),
                    }))
                  }
                />
                <em>min</em>
              </div>
              <small>Days that reach this count toward the focus goal.</small>
            </label>
            <label>
              <span>Daily browsing budget</span>
              <div className="settings-number">
                <input
                  type="number"
                  min={30}
                  max={1440}
                  value={goals.budget}
                  inputMode="numeric"
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      budget: event.target.value
                        .replace(/[^0-9]/g, "")
                        .slice(0, 4),
                    }))
                  }
                  onBlur={() =>
                    setGoals((value) => ({
                      ...value,
                      budget: String(
                        Math.min(
                          1440,
                          Math.max(30, Number(value.budget) || 30),
                        ),
                      ),
                    }))
                  }
                />
                <em>min</em>
              </div>
              <small>Used for budget days, streaks and Insights comparisons.</small>
            </label>
            <label>
              <span>Late-night window</span>
              <div className="settings-time-pair">
                <select
                  value={goals.lateStart}
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      lateStart: Number(event.target.value),
                    }))
                  }
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <option value={hour} key={`late-start-${hour}`}>
                      {String(hour).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
                <em>to</em>
                <select
                  value={goals.lateEnd}
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      lateEnd: Number(event.target.value),
                    }))
                  }
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <option value={hour} key={`late-end-${hour}`}>
                      {String(hour).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
              </div>
              <small>Used for after-hours totals, night counts and alerts.</small>
            </label>
            <label>
              <span>Week starts on</span>
              <div className="settings-time-pair">
                <select
                  value={goals.weekStart}
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      weekStart: Number(event.target.value),
                    }))
                  }
                >
                  <option value={0}>Monday</option>
                  <option value={6}>Sunday</option>
                </select>
              </div>
              <small>Sets the first day of the week in weekly rhythm grids.</small>
            </label>
          </div>
          <div className="settings-goal-foot">
            <button
              type="button"
              className="btn btn-primary"
              onClick={saveGoals}
              disabled={savingGoals}
            >
              {savingGoals ? "Saving…" : "Save preferences"}
            </button>
            <span>Changes apply to new analysis requests immediately.</span>
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Focus mode</h2>
              <p className="card-sub">
                Exempt the websites that should stay reachable while a focus
                timer runs. Everything else is blocked.
              </p>
            </div>
            <span className="badge">
              {allowedDomains.length}{" "}
              {allowedDomains.length === 1 ? "site" : "sites"}
            </span>
          </div>

          <div className="focus-domain-section">
            <div className="focus-domain-head">
              <div>
                <h3>Allowed websites</h3>
                <p>
                  Exempt the sites that should stay open in the browser while a
                  focus block runs. The dashboard is always allowed.
                </p>
              </div>
              <span className="badge">{allowedDomains.length} exempt</span>
            </div>
            <form className="focus-domain-form" onSubmit={addDomain}>
              <Globe2 size={14} aria-hidden="true" />
              <input
                type="text"
                inputMode="url"
                spellCheck={false}
                placeholder="github.com"
                value={domainDraft}
                onChange={(event) => setDomainDraft(event.target.value)}
                aria-label="Add an allowed website"
              />
              <button type="submit" className="btn">
                Add site
              </button>
            </form>
            {allowedDomains.length > 0 ? (
              <div className="focus-domain-list">
                {allowedDomains.map((domain) => (
                  <span className="focus-domain-chip" key={domain}>
                    <Globe2 size={11} aria-hidden="true" />
                    {domain}
                    <button
                      type="button"
                      aria-label={`Remove ${domain} from focus exemptions`}
                      onClick={() => removeDomain(domain)}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="focus-domain-empty">
                No websites exempt. During focus mode the browser extension
                blocks every site except this dashboard.
              </p>
            )}
          </div>

          <div className="card-foot-note">
            Allowed websites stay open in the browser extension during a focus
            block; every other site is replaced by the focus screen. Changes save
            instantly and reach this browser within about 15 seconds.
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Your data</h2>
              <p className="card-sub">
                Download the last 365 days of tracked browser and focus
                history as a JSON file.
              </p>
            </div>
          </div>
          <div className="settings-export-row">
            <div>
              <strong>Full workspace export</strong>
              <span>
                Daily totals, site rows, visits, focus blocks, goals
                and preferences. Hostnames only, never page content.
              </span>
            </div>
            <button
              type="button"
              className="btn"
              onClick={exportData}
              disabled={exporting}
            >
              <Download size={14} />
              {exporting ? "Preparing…" : "Download JSON"}
            </button>
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          id="feedback"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Feedback</h2>
              <p className="card-sub">
                Tell us what to fix or build next — or rate Liveit where you
                installed it.
              </p>
            </div>
          </div>
          <div className="feedback-settings">
            <FeedbackForm />
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Legal</h2>
              <p className="card-sub">
                Privacy, terms and cookie information for this installation.
              </p>
            </div>
          </div>
          <div className="legal-links">
            <Link to="/privacy">Privacy policy</Link>
            <Link to="/terms">Terms of service</Link>
            <Link to="/cookies">Cookie policy</Link>
            <Link to="/data-deletion">Data deletion</Link>
            <Link to="/accessibility">Accessibility</Link>
            <Link to="/contact">Contact</Link>
            <Link to="/complaints">Complaints</Link>
            <DonateLink />
          </div>
        </motion.section>

        <motion.section
          className="card settings-card support-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Support Liveit</h2>
              <p className="card-sub">Free forever — donations are optional.</p>
            </div>
          </div>
          <div className="support-card-body">
            <p>
              No ads, no tracking and no paid tier. If Liveit helps you, an
              optional tip keeps it running — and the coffee coming.
            </p>
            <div className="support-card-action">
              <DonateLink className="btn btn-primary" onDonate={noteDonation} />
              {donated && (
                <span className="support-thanks" role="status">
                  <Heart size={13} aria-hidden="true" /> Thank you — you&apos;re
                  keeping Liveit free for everyone.
                </span>
              )}
            </div>
          </div>
        </motion.section>
      </div>
    </motion.main>
  );
}
