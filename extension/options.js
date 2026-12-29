// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

const DEFAULT_BACKEND = "https://liveit.site";

const status = document.getElementById("status");
const total = document.getElementById("total");
const current = document.getElementById("current");
const range = document.getElementById("range");
const lastSync = document.getElementById("lastSync");
const dashboard = document.getElementById("dashboard");
const sync = document.getElementById("sync");
const connectionStatus = document.getElementById("connectionStatus");
const autoUpdate = document.getElementById("autoUpdate");
const checkUpdate = document.getElementById("checkUpdate");
const applyUpdate = document.getElementById("applyUpdate");
const updateStatus = document.getElementById("updateStatus");
const version = document.getElementById("version");

function formatMinutes(value) {
  const minutes = Math.max(0, Math.round(Number(value) || 0));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function dashboardFor(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return `${DEFAULT_BACKEND}/app/browser`;
    }
    return `${parsed.origin}/app/browser`;
  } catch {
    return `${DEFAULT_BACKEND}/app/browser`;
  }
}

async function send(message) {
  try {
    return await ext.runtime.sendMessage(message);
  } catch {
    return null;
  }
}

async function loadSettings() {
  try {
    const stored = await ext.storage.local.get("liveit:settings");
    const value = stored["liveit:settings"] || {};
    autoUpdate.checked = value.autoUpdate !== false;
  } catch {
    autoUpdate.checked = true;
  }
}

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    status.textContent = "The tracker service is starting…";
    return;
  }
  if (result.tokenSet) {
    connectionStatus.textContent = "Connected. This browser is syncing.";
    connectionStatus.style.color = "#30d158";
  } else {
    connectionStatus.textContent =
      "Not connected yet. Open the Liveit dashboard while signed in — this browser connects automatically.";
    connectionStatus.style.color = "#f59e0b";
  }
  total.textContent = formatMinutes(result.totalMinutes);
  current.textContent = result.current
    ? `${result.current.label} · ${formatMinutes(result.current.minutes)}`
    : "—";
  range.textContent =
    result.firstOpen && result.lastClose
      ? `${new Date(result.firstOpen).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })} → ${new Date(result.lastClose).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`
      : "—";
  lastSync.textContent = result.lastSync
    ? new Date(result.lastSync).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "never";
  dashboard.href = dashboardFor(result.backendUrl);
  if (result.version && version) version.textContent = `v${result.version}`;
  if (applyUpdate) {
    applyUpdate.style.display =
      result.updateReady && !result.autoUpdate ? "inline-block" : "none";
  }
}

sync.addEventListener("click", async () => {
  sync.disabled = true;
  status.textContent = "Syncing…";
  const result = await send({ type: "liveit-sync" });
  sync.disabled = false;
  if (!result) {
    status.textContent = "The tracker service is starting…";
  } else if (result.ok) {
    status.textContent = result.skipped
      ? "Already up to date — nothing new."
      : `Synced ${result.sites ?? 0} sites · ${formatMinutes(
          result.minutes ?? 0,
        )}.`;
  } else if (result.reason === "empty") {
    status.textContent = "Nothing tracked yet today.";
  } else if (result.reason === "missing-token") {
    status.textContent = "Open the dashboard to connect this browser.";
  } else {
    status.textContent = `Sync failed: ${result.reason}`;
  }
  await refresh();
});

autoUpdate.addEventListener("change", async () => {
  await send({
    type: "liveit-settings",
    settings: { autoUpdate: autoUpdate.checked },
  });
  updateStatus.textContent = autoUpdate.checked
    ? "Automatic updates are on."
    : "Automatic updates are off — you will be asked before restarting.";
  updateStatus.style.color = "#aaa294";
  await refresh();
});

checkUpdate.addEventListener("click", async () => {
  checkUpdate.disabled = true;
  updateStatus.textContent = "Checking for updates…";
  updateStatus.style.color = "#aaa294";
  const result = await send({ type: "liveit-check-update" });
  checkUpdate.disabled = false;
  if (!result || !result.supported) {
    updateStatus.textContent =
      "Your browser's add-on store updates this extension automatically.";
    updateStatus.style.color = "#aaa294";
    return;
  }
  if (result.available || result.status === "update_available") {
    updateStatus.textContent = result.autoUpdate
      ? "Update available — applying automatically. Liveit will restart itself."
      : "Update available — press Restart to update.";
    updateStatus.style.color = "#30d158";
  } else if (result.status === "no_update") {
    updateStatus.textContent = `You're on the latest version (v${result.current}).`;
    updateStatus.style.color = "#30d158";
  } else if (result.status === "throttled") {
    updateStatus.textContent =
      "Checked recently — your browser will check again shortly.";
    updateStatus.style.color = "#aaa294";
  } else {
    updateStatus.textContent =
      "Couldn't check for updates right now. Try again in a moment.";
    updateStatus.style.color = "#ef4444";
  }
  await refresh();
});

applyUpdate.addEventListener("click", async () => {
  applyUpdate.disabled = true;
  applyUpdate.textContent = "Updating…";
  const result = await send({ type: "liveit-apply-update" });
  if (!result?.ok) {
    applyUpdate.disabled = false;
    applyUpdate.textContent = "Restart to update";
    updateStatus.textContent =
      result?.reason === "focus-active"
        ? "Finish or stop focus mode before restarting to update."
        : "Could not restart the extension. Try again.";
    updateStatus.style.color = "#ef4444";
  }
});

loadSettings();
refresh();
setInterval(refresh, 3000);

// Reflect pairing and preference changes made elsewhere (dashboard connect,
// unpair, a 401 clear or another options tab) in an already-open page.
if (ext.storage?.onChanged) {
  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["liveit:settings"]) return;
    const value = changes["liveit:settings"].newValue || {};
    autoUpdate.checked = value.autoUpdate !== false;
  });
}
