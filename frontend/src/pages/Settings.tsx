import { useEffect, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { Save } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { PageSkeleton, ErrorState } from "../components/States";
import { useToast } from "../components/Toast";
import { useApi } from "../hooks";
import { api } from "../api";
import type { ProfileResponse } from "../types";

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
  const toast = useToast();

  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [focusGoal, setFocusGoal] = useState("150");
  const [screenBudget, setScreenBudget] = useState("240");
  const [trackApps, setTrackApps] = useState(true);
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackTouches, setTrackTouches] = useState(true);
  const [trackReels, setTrackReels] = useState(true);
  const [overlay, setOverlay] = useState(false);
  const [syncInterval, setSyncInterval] = useState("15");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setName(data.name);
    setHandle(data.handle);
    setFocusGoal(String(data.daily_focus_goal));
    setScreenBudget(String(data.screen_budget));
    setTrackApps(data.track_apps);
    setTrackOpens(data.track_opens);
    setTrackTouches(data.track_touches);
    setTrackReels(data.track_reels);
    setOverlay(data.overlay_bubble);
    setSyncInterval(String(data.sync_interval_minutes));
  }, [data]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api("/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name,
          handle,
          daily_focus_goal: Number(focusGoal),
          screen_budget: Number(screenBudget),
          track_apps: trackApps,
          track_opens: trackOpens,
          track_touches: trackTouches,
          track_reels: trackReels,
          overlay_bubble: overlay,
          sync_interval_minutes: Number(syncInterval),
        }),
      });
      toast("Settings saved");
      reload();
    } catch {
      toast("Could not save settings");
    } finally {
      setSaving(false);
    }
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
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
    >
      <PageHeader
        eyebrow="Preferences"
        title="Settings"
        subtitle="What the tracker records, what it ignores, and the targets the dashboard measures against."
      />

      <form className="settings-stack" onSubmit={save}>
        <motion.section
          className="card settings-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-head">
            <div>
              <h2 className="card-title">Profile &amp; targets</h2>
              <p className="card-sub">One person, one workspace</p>
            </div>
          </div>
          <div className="settings-grid">
            <label className="field">
              <span className="field-label">Name</span>
              <input
                className="input"
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Handle</span>
              <input
                className="input"
                value={handle}
                maxLength={80}
                onChange={(event) => setHandle(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Daily focus goal (minutes)</span>
              <input
                className="input"
                type="number"
                min={30}
                max={720}
                value={focusGoal}
                onChange={(event) => setFocusGoal(event.target.value)}
              />
              <span className="field-hint">A streak needs 90 minutes; aim higher.</span>
            </label>
            <label className="field">
              <span className="field-label">Screen budget (minutes)</span>
              <input
                className="input"
                type="number"
                min={30}
                max={1440}
                value={screenBudget}
                onChange={(event) => setScreenBudget(event.target.value)}
              />
              <span className="field-hint">When the phone should start leaving you alone.</span>
            </label>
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
              <h2 className="card-title">Tracking</h2>
              <p className="card-sub">
                The Android tracker reads these flags. Turn off anything you don&apos;t want recorded.
              </p>
            </div>
          </div>
          <div className="tracking-list">
            <ToggleRow
              label="Record app time"
              detail="Foreground minutes for every app."
              checked={trackApps}
              onChange={setTrackApps}
            />
            <ToggleRow
              label="Count app opens"
              detail="How many times an app comes to the front."
              checked={trackOpens}
              onChange={setTrackOpens}
            />
            <ToggleRow
              label="Count touches"
              detail="Touch interactions inside the foreground app."
              checked={trackTouches}
              onChange={setTrackTouches}
            />
            <ToggleRow
              label="Count reels"
              detail="Short-video scrolls in Instagram, YouTube, TikTok and others."
              checked={trackReels}
              onChange={setTrackReels}
            />
            <ToggleRow
              label="Focus bubble"
              detail="The optional floating pill over other apps."
              checked={overlay}
              onChange={setOverlay}
            />
            <label className="field tracking-interval">
              <span className="field-label">Sync interval (minutes)</span>
              <input
                className="input"
                type="number"
                min={5}
                max={120}
                step={5}
                value={syncInterval}
                onChange={(event) => setSyncInterval(event.target.value)}
              />
              <span className="field-hint">
                How often the phone uploads its daily aggregate.
              </span>
            </label>
          </div>
        </motion.section>

        <div className="settings-foot settings-foot-bar">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Save size={14} />
            {saving ? "Saving…" : "Save changes"}
          </button>
          <span className="field-hint">
            Settings apply to the tracker on your next sync.
          </span>
        </div>
      </form>
    </motion.main>
  );
}
