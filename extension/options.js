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
const backendUrl = document.getElementById("backendUrl");
const token = document.getElementById("token");
const save = document.getElementById("save");
const connectionStatus = document.getElementById("connectionStatus");
const setupGuide = document.getElementById("setupGuide");
const setupDashboardLink = document.getElementById("setupDashboardLink");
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

// The last values the form was filled from storage. Save sends only fields that
// changed since these, so a long-open Settings tab cannot overwrite (or wipe) a
// pairing the dashboard created after the tab loaded.
let loadedToken = "";
let loadedBackend = DEFAULT_BACKEND;
let lastTokenSet = null;

function applyStored(value, preserveEdits = false) {
  const nextBackend = value.backendUrl || DEFAULT_BACKEND;
  const nextToken = value.token || "";
  // On an external update, leave fields the person has edited alone (even
  // after the field loses focus) while still updating the baseline so Save
  // compares their draft against the latest stored credential.
  const backendEdited =
    preserveEdits && backendUrl.value.trim() !== loadedBackend;
  const tokenEdited = preserveEdits && token.value.trim() !== loadedToken;
  loadedBackend = nextBackend;
  loadedToken = nextToken;
  if (!backendEdited) backendUrl.value = loadedBackend;
  if (!tokenEdited) token.value = loadedToken;
  autoUpdate.checked = value.autoUpdate !== false;
  if (!loadedToken) {
    setupGuide.style.display = "block";
    connectionStatus.textContent =
      "Not connected yet. Open the dashboard to connect this browser.";
    connectionStatus.style.color = "#f59e0b";
  } else {
    setupGuide.style.display = "none";
  }
  setupDashboardLink.href = dashboardFor(loadedBackend);
}

async function loadSettings() {
  try {
    const stored = await ext.storage.local.get("liveit:settings");
    applyStored(stored["liveit:settings"] || {});
  } catch {
    loadedBackend = DEFAULT_BACKEND;
    loadedToken = "";
    backendUrl.value = DEFAULT_BACKEND;
    token.value = "";
    setupGuide.style.display = "block";
  }
}

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    status.textContent = "The tracker service is starting…";
    return;
  }
  if (!result.tokenSet) {
    setupGuide.style.display = "block";
    if (lastTokenSet !== false) {
      connectionStatus.textContent =
        "Not connected yet. Open the dashboard to connect this browser.";
      connectionStatus.style.color = "#f59e0b";
    }
  } else {
    setupGuide.style.display = "none";
    if (lastTokenSet !== true) {
      connectionStatus.textContent = "Connected. This browser is syncing.";
      connectionStatus.style.color = "#30d158";
    }
  }
  lastTokenSet = Boolean(result.tokenSet);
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

save.addEventListener("click", async () => {
  save.disabled = true;
  connectionStatus.textContent = "Saving…";
  connectionStatus.style.color = "#aaa294";
  // A custom/self-hosted backend lives outside the declared host list, so it
  // needs host permission at runtime. This click is a user gesture; asking
  // anywhere else is ignored by the browser.
  try {
    const parsed = new URL(backendUrl.value.trim() || DEFAULT_BACKEND);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      await ext.permissions.request({ origins: [`${parsed.origin}/*`] });
    }
  } catch {
    /* keep saving: sync will surface a permission failure */
  }
  const nextBackend = backendUrl.value.trim() || DEFAULT_BACKEND;
  const nextToken = token.value.trim();
  // Send only credential fields the person actually edited. A long-open tab
  // must not resubmit a stale (empty or old) token and unpair/down-pair a
  // connection the dashboard made since the form loaded; autoUpdate and an
  // untouched token are only written when they differ from storage.
  const settings = { autoUpdate: autoUpdate.checked };
  if (nextBackend !== loadedBackend) settings.backendUrl = nextBackend;
  if (nextToken !== loadedToken) settings.token = nextToken;
  const result = await send({ type: "liveit-settings", settings });
  save.disabled = false;
  if (!result) {
    connectionStatus.textContent = "Could not save the connection.";
    connectionStatus.style.color = "#ef4444";
    return;
  }
  loadedBackend = result.backendUrl || loadedBackend;
  loadedToken = result.token || "";
  backendUrl.value = loadedBackend;
  token.value = loadedToken;
  setupDashboardLink.href = dashboardFor(loadedBackend);

  if (result.token) {
    connectionStatus.textContent = "Connection saved. Syncing now…";
    connectionStatus.style.color = "#30d158";
    setupGuide.style.display = "none";
    const syncResult = await send({ type: "liveit-sync" });
    if (!syncResult) {
      status.textContent = "The tracker service is starting…";
    } else if (syncResult.ok) {
      status.textContent = syncResult.skipped
        ? "Already up to date — nothing new."
        : `Synced ${syncResult.sites ?? 0} sites · ${formatMinutes(
            syncResult.minutes ?? 0,
          )}.`;
    } else if (
      syncResult.reason !== "empty" &&
      syncResult.reason !== "missing-token"
    ) {
      status.textContent = `Sync failed: ${syncResult.reason}`;
    }
    lastTokenSet = true;
    connectionStatus.textContent = "Connected. This browser is syncing.";
    connectionStatus.style.color = "#30d158";
  } else {
    connectionStatus.textContent =
      "Saved without a token. Connect from the dashboard or paste one below.";
    connectionStatus.style.color = "#f59e0b";
    setupGuide.style.display = "block";
    lastTokenSet = false;
  }
  await refresh();
});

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
    updateStatus.textContent = "Could not restart the extension. Try again.";
    updateStatus.style.color = "#ef4444";
  }
});

loadSettings();
refresh();
setInterval(refresh, 3000);

// Reflect pairing changes made elsewhere (dashboard connect/unpair, a 401 clear)
// in an already-open tab, so its save can't act on a stale baseline — but never
// clobber a credential the person is mid-typing.
if (ext.storage?.onChanged) {
  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["liveit:settings"]) return;
    applyStored(changes["liveit:settings"].newValue || {}, true);
  });
}
