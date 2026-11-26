import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { AppIcon } from "../components/AppIcon";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api } from "../api";
import type { AppsOverview, ProfileResponse } from "../types";

interface Flags {
  apps: boolean;
  opens: boolean;
  touches: boolean;
  reels: boolean;
}

function ToggleRow({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span className="toggle-copy">
        <strong>{label}</strong>
        <em>{detail}</em>
      </span>
      <span className="switch">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="switch-track" aria-hidden="true" />
      </span>
    </label>
  );
}

export function SettingsPage() {
  const { data, error, reload } = useApi<ProfileResponse>("/profile");
  const apps = useApi<AppsOverview>("/apps?days=90");
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [signingOut, setSigningOut] = useState(false);
  const [allowed, setAllowed] = useState<string[]>([]);
  const allowQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [flags, setFlags] = useState<Flags>({
    apps: true,
    opens: true,
    touches: true,
    reels: true,
  });

  useEffect(() => {
    if (!data) return;
    setFlags({
      apps: data.track_apps,
      opens: data.track_opens,
      touches: data.track_touches,
      reels: data.track_reels,
    });
    setAllowed(data.focus_allowed_packages ?? []);
  }, [data]);

  const update = (patch: Partial<Flags>) => {
    const next = { ...flags, ...patch };
    setFlags(next);
    void api("/profile", {
      method: "PATCH",
      body: JSON.stringify({
        track_apps: next.apps,
        track_opens: next.opens,
        track_touches: next.touches,
        track_reels: next.reels,
      }),
    }).catch(() => {
      toast("Could not update tracking");
      reload();
    });
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await logout();
    navigate("/", { replace: true });
  };

  const toggleAllowed = (packageName: string) => {
    const next = allowed.includes(packageName)
      ? allowed.filter((item) => item !== packageName)
      : [...allowed, packageName];
    setAllowed(next);
    allowQueue.current = allowQueue.current
      .catch(() => undefined)
      .then(() =>
        api("/profile", {
          method: "PATCH",
          body: JSON.stringify({ focus_allowed_packages: next }),
        }),
      )
      .catch(() => {
        toast("Could not update focus apps");
        reload();
      });
  };

  const tracked = apps.data?.range ?? [];
  const focusApps = [
    ...tracked.map((app) => ({
      package: app.package,
      app_name: app.app_name,
      category: app.category,
    })),
    ...allowed
      .filter((pkg) => !tracked.some((app) => app.package === pkg))
      .map((pkg) => ({
        package: pkg,
        app_name: pkg,
        category: "Allowed earlier",
      })),
  ];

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
        subtitle="What the tracker records, which apps survive focus mode, and the account it belongs to."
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
            <span className="account-avatar">
              {user?.picture ? (
                <img
                  src={user.picture}
                  alt=""
                  referrerPolicy="no-referrer"
                />
              ) : (
                (user?.name?.[0] ?? "?")
              )}
            </span>
            <div className="account-copy">
              <strong>{user?.name ?? "Your account"}</strong>
              <span>{user?.email ?? ""}</span>
            </div>
            <button
              type="button"
              className="btn"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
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
                Only checked apps can open while a focus timer runs. Everything
                else is sent back to your home screen.
              </p>
            </div>
            <span className="badge">{allowed.length} allowed</span>
          </div>

          {apps.loading && !apps.data ? (
            <p className="empty-note">Loading your apps…</p>
          ) : focusApps.length === 0 ? (
            <p className="empty-note">
              No apps tracked yet. Once your phone syncs, they appear here so you
              can pick the ones that stay available.
            </p>
          ) : (
            <div className="focus-app-list">
              {focusApps.map((app) => {
                const checked = allowed.includes(app.package);
                return (
                  <label
                    key={app.package}
                    className={`focus-app${checked ? " active" : ""}`}
                  >
                    <AppIcon pkg={app.package} size={28} />
                    <span className="focus-app-copy">
                      <strong>{app.app_name}</strong>
                      <em>{checked ? "Allowed in focus" : app.category}</em>
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAllowed(app.package)}
                    />
                  </label>
                );
              })}
            </div>
          )}

          <div className="card-foot-note">
            Checked apps are always counted as focus time — not other screen
            time — whenever you use them. If none are checked, productivity apps
            count as focus by default. Changes save instantly and reach the phone
            within about 15 seconds. With nothing checked, focus mode blocks every
            app except what the phone needs to stay usable: home, phone, keyboard,
            notifications and Settings. That escape hatch is deliberate — you can
            always turn the lock off from this page.
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Tracking</h2>
              <p className="card-sub">
                The Android tracker reads these flags. Turn off anything you
                don&apos;t want recorded.
              </p>
            </div>
          </div>
          <div className="tracking-list">
            <ToggleRow
              label="Record app time"
              detail="Foreground minutes for every app."
              checked={flags.apps}
              onChange={(value) => update({ apps: value })}
            />
            <ToggleRow
              label="Count app opens"
              detail="How many times an app comes to the front."
              checked={flags.opens}
              onChange={(value) => update({ opens: value })}
            />
            <ToggleRow
              label="Count touches"
              detail="Touch interactions inside the foreground app."
              checked={flags.touches}
              onChange={(value) => update({ touches: value })}
            />
            <ToggleRow
              label="Count reels"
              detail="Short-video scrolls in Instagram, YouTube, TikTok and others."
              checked={flags.reels}
              onChange={(value) => update({ reels: value })}
            />
          </div>
          <div className="card-foot-note">
            Changes save instantly and apply on the next phone sync.
          </div>
        </motion.section>

        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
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
          </div>
        </motion.section>
      </div>
    </motion.main>
  );
}
