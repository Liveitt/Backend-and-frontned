import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { Copy, Download, Globe2, RefreshCw, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { PageHeader } from "../components/PageHeader";
import { AppIcon } from "../components/AppIcon";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi, clearApiCache } from "../hooks";
import { api } from "../api";
import type {
  AppsOverview,
  DeviceCreateResponse,
  DeviceListResponse,
  FocusLockResponse,
  ProfileResponse,
} from "../types";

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
  const lock = useApi<FocusLockResponse>("/focus/lock");
  const devices = useApi<DeviceListResponse>("/devices");
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [deviceName, setDeviceName] = useState("");
  const [newDeviceToken, setNewDeviceToken] = useState<string | null>(null);
  const [creatingDevice, setCreatingDevice] = useState(false);
  const [revokingDevice, setRevokingDevice] = useState<number | "all" | null>(
    null,
  );

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} copied`);
    } catch {
      toast(`Could not copy the ${label.toLowerCase()}`);
    }
  };

  const createDevice = async () => {
    if (creatingDevice) return;
    setCreatingDevice(true);
    try {
      const result = await api<DeviceCreateResponse>("/devices", {
        method: "POST",
        body: JSON.stringify({ name: deviceName.trim() || "Device" }),
      });
      setNewDeviceToken(result.token);
      setDeviceName("");
      devices.reload();
      toast("Device token created — copy it now");
    } catch {
      toast("Could not create a device token");
    } finally {
      setCreatingDevice(false);
    }
  };

  const revokeDevice = async (id: number) => {
    if (
      !window.confirm(
        "Revoke this device token? That device will stop syncing immediately.",
      )
    ) {
      return;
    }
    setRevokingDevice(id);
    try {
      await api(`/devices/${id}/revoke`, { method: "POST" });
      devices.reload();
      toast("Device revoked");
    } catch {
      toast("Could not revoke that device");
    } finally {
      setRevokingDevice(null);
    }
  };

  const revokeAllDevices = async () => {
    if (
      !window.confirm(
        "Revoke every device token for this account? Every phone and browser will stop syncing until you create new tokens.",
      )
    ) {
      return;
    }
    setRevokingDevice("all");
    try {
      await api("/devices/revoke-all", { method: "POST" });
      devices.reload();
      toast("All device tokens revoked");
    } catch {
      toast("Could not revoke device tokens");
    } finally {
      setRevokingDevice(null);
    }
  };

  const [signingOut, setSigningOut] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [allowedDomains, setAllowedDomains] = useState<string[]>([]);
  const [domainDraft, setDomainDraft] = useState("");
  const allowQueue = useRef<Promise<unknown>>(Promise.resolve());
  // Editable goal fields are hydrated once. Reloading the profile after an
  // unrelated toggle used to overwrite whatever the user was still editing.
  const hydratedSettings = useRef(false);
  const [flags, setFlags] = useState<Flags>({
    apps: true,
    opens: true,
    touches: true,
    reels: true,
  });
  const [goals, setGoals] = useState({
    focus: 150,
    budget: 240,
    lateStart: 22,
    lateEnd: 6,
    weekStart: 0,
  });
  const [savingGoals, setSavingGoals] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [syncInterval, setSyncInterval] = useState(15);
  const [overlay, setOverlay] = useState(false);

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
    setFlags({
      apps: data.track_apps,
      opens: data.track_opens,
      touches: data.track_touches,
      reels: data.track_reels,
    });
    setAllowed(data.focus_allowed_packages ?? []);
    setAllowedDomains(data.focus_allowed_domains ?? []);
    if (!hydratedSettings.current) {
      hydratedSettings.current = true;
      setGoals({
        focus: data.daily_focus_goal,
        budget: data.screen_budget,
        lateStart: data.late_night_start ?? 22,
        lateEnd: data.late_night_end ?? 6,
        weekStart: data.week_start ?? 0,
      });
      setSyncInterval(data.sync_interval_minutes ?? 15);
      setOverlay(data.overlay_bubble ?? false);
    }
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

  const patchProfile = (body: Record<string, unknown>) => {
    void api("/profile", {
      method: "PATCH",
      body: JSON.stringify(body),
    })
      .then(() => {
        clearApiCache();
        reload();
      })
      .catch(() => toast("Could not update settings"));
  };

  const saveGoals = async () => {    setSavingGoals(true);
    try {
      await api("/profile", {
        method: "PATCH",
        body: JSON.stringify({
          daily_focus_goal: goals.focus,
          screen_budget: goals.budget,
          late_night_start: goals.lateStart,
          late_night_end: goals.lateEnd,
          week_start: goals.weekStart,
        }),
      });
      toast("Goals and rhythm preferences saved");
      clearApiCache();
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
      const response = await fetch("/api/export?days=365", {
        credentials: "include",
      });
      if (!response.ok) throw new Error("Export failed");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `liveit-export-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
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
        "Sign out everywhere and revoke every device token? Every phone and browser stops syncing until you sign in again and create new tokens.",
      )
    ) {
      return;
    }
    setSigningOutAll(true);
    try {
      await api("/auth/logout-all", { method: "POST" });
      // The server session and device tokens are gone; clear the local user
      // and caches too so the landing page does not still look signed in.
      await logout();
      navigate("/", { replace: true });
    } catch {
      toast("Could not sign out everywhere");
    } finally {
      setSigningOutAll(false);
    }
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
      .then(() => {
        clearApiCache();
        reload();
      })
      .catch(() => {
        toast("Could not update focus apps");
        reload();
      });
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
    setAllowedDomains(next);
    allowQueue.current = allowQueue.current
      .catch(() => undefined)
      .then(() =>
        api("/profile", {
          method: "PATCH",
          body: JSON.stringify({ focus_allowed_domains: next }),
        }),
      )
      .then(() => {
        clearApiCache();
        reload();
      })
      .catch(() => {
        toast("Could not update focus sites");
        reload();
      });
  };

  const addDomain = (event: FormEvent) => {
    event.preventDefault();
    const domain = normalizeDomain(domainDraft);
    if (!domain) return;
    const valid =
      domain === "localhost" ||
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
        domain,
      );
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
                Targets that shape Home, Insights, Average usage and Focus.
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
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      focus: Math.max(30, Number(event.target.value) || 30),
                    }))
                  }
                />
                <em>min</em>
              </div>
              <small>Days that reach this count toward the focus goal.</small>
            </label>
            <label>
              <span>Daily screen budget</span>
              <div className="settings-number">
                <input
                  type="number"
                  min={30}
                  max={1440}
                  value={goals.budget}
                  onChange={(event) =>
                    setGoals((value) => ({
                      ...value,
                      budget: Math.max(30, Number(event.target.value) || 30),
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
              <small>Sets the boundary for weekly rhythm and review views.</small>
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
                Exempt the apps and websites that should stay reachable while a
                focus timer runs. Everything else is blocked.
              </p>
            </div>
            <span className="badge">
              {allowed.length} apps · {allowedDomains.length} sites
            </span>
          </div>

          <div className="focus-domain-head focus-app-head">
            <div>
              <h3>Allowed apps</h3>
              <p>
                Apps that stay available on the phone while a focus block runs.
              </p>
            </div>
            <span className="badge">{allowed.length} exempt</span>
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
            Checked apps are always counted as focus time — not other screen
            time — whenever you use them. If none are checked, productivity apps
            count as focus by default. Allowed websites stay open in the browser
            extension during a focus block; every other site is replaced by the
            focus screen. Changes save instantly and reach the phone and browser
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
          transition={{ duration: 0.45, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Device connection</h2>
              <p className="card-sub">
                Create a separate token for each phone or browser. A token is
                bound to the first device that uses it and can be revoked alone.
              </p>
            </div>
          </div>
          <div className="device-connection">
            <div className="device-connection-row">
              <span className="device-connection-label">Server address</span>
              <code className="device-connection-value">
                {window.location.origin}
              </code>
              <button
                type="button"
                className="btn"
                onClick={() => copyText(window.location.origin, "Server address")}
              >
                <Copy size={13} /> Copy
              </button>
            </div>
            <div className="device-connection-row">
              <span className="device-connection-label">Add device</span>
              <input
                className="device-name-input"
                type="text"
                maxLength={80}
                value={deviceName}
                placeholder="e.g. Android phone"
                onChange={(event) => setDeviceName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void createDevice();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={createDevice}
                disabled={creatingDevice}
              >
                <RefreshCw size={13} /> Create token
              </button>
            </div>
            {newDeviceToken && (
              <div className="device-token-once">
                <div>
                  <strong>Copy this token now.</strong>
                  <span>
                    It is shown once and only its hash is stored on the server.
                    Paste it into the device immediately.
                  </span>
                </div>
                <code>{newDeviceToken}</code>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => copyText(newDeviceToken, "Token")}
                >
                  <Copy size={13} /> Copy token
                </button>
              </div>
            )}
            <div className="device-list">
              {!devices.data ? (
                <p className="empty-note">
                  {devices.error
                    ? `Could not load devices: ${devices.error}`
                    : "Loading devices…"}
                </p>
              ) : devices.data.devices.length === 0 ? (
                <p className="empty-note">
                  No devices yet. Create a token above, then paste it into the
                  Android app or browser extension.
                </p>
              ) : (
                devices.data.devices.map((device) => (
                  <div
                    className={`device-row${device.revoked ? " revoked" : ""}`}
                    key={device.id}
                  >
                    <div className="device-row-copy">
                      <strong>{device.name}</strong>
                      <span>
                        {device.revoked
                          ? `Revoked · ${device.revoked_reason || "security"}`
                          : device.bound
                            ? `Bound · ${device.token_hint}`
                            : `Waiting for first use · ${device.token_hint}`}
                      </span>
                      <em>
                        {device.last_seen
                          ? `Last seen ${new Date(
                              device.last_seen,
                            ).toLocaleString("en-US", {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`
                          : "Never used"}
                      </em>
                    </div>
                    {!device.revoked && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => revokeDevice(device.id)}
                        disabled={revokingDevice === device.id}
                      >
                        <X size={13} /> Revoke
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            <div className="device-list-actions">
              <button
                type="button"
                className="btn"
                onClick={revokeAllDevices}
                disabled={
                  revokingDevice === "all" ||
                  !devices.data?.devices.some((device) => !device.revoked)
                }
              >
                Revoke all devices
              </button>
            </div>
          </div>
          <div className="card-foot-note">
            A token used from a different device is revoked instantly and every
            browser session for this account is signed out. Create one token per
            device.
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
              <h2 className="card-title">Device & sync</h2>
              <p className="card-sub">
                How often the Android tracker checks in and what it shows on top
                of other apps.
              </p>
            </div>
          </div>
          <div className="settings-device-row">
            <label>
              <span>Sync every</span>
              <select
                value={syncInterval}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setSyncInterval(value);
                  patchProfile({ sync_interval_minutes: value });
                }}
              >
                <option value={5}>5 minutes</option>
                <option value={10}>10 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={120}>120 minutes</option>
              </select>
            </label>
            <ToggleRow
              label="Overlay bubble"
              detail="Show a small floating Liveit shortcut over other apps."
              checked={overlay}
              onChange={(value) => {
                setOverlay(value);
                patchProfile({ overlay_bubble: value });
              }}
            />
          </div>
          <div className="card-foot-note">
            The phone applies both settings on its next sync. Shorter intervals
            give fresher analysis at the cost of more background checks.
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
                Download the last 365 days of tracked app, browser and focus
                history as a JSON file.
              </p>
            </div>
          </div>
          <div className="settings-export-row">
            <div>
              <strong>Full workspace export</strong>
              <span>
                Daily totals, app and site rows, visits, focus blocks, goals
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
