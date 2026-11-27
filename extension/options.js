// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

const DEFAULT_BACKEND = "https://liveit.fastapicloud.dev";
const CLOUD_BACKEND = "https://liveit.fastapicloud.dev";
const LOCAL_BACKEND = "http://localhost:8180";

const enabled = document.getElementById("enabled");
const backend = document.getElementById("backend");
const status = document.getElementById("status");
const total = document.getElementById("total");
const current = document.getElementById("current");
const range = document.getElementById("range");
const lastSync = document.getElementById("lastSync");
const dashboard = document.getElementById("dashboard");
const save = document.getElementById("save");
const test = document.getElementById("test");
const sync = document.getElementById("sync");

let firstLoad = true;

function formatMinutes(value) {
  const minutes = Math.max(0, Math.round(Number(value) || 0));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function normalizeBackend(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  return raw || DEFAULT_BACKEND;
}

function dashboardFor(url) {
  try {
    return `${new URL(url).origin}/app/browser`;
  } catch {
    return `${CLOUD_BACKEND}/app/browser`;
  }
}

async function send(message) {
  try {
    return await ext.runtime.sendMessage(message);
  } catch {
    return null;
  }
}

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    status.textContent = "The tracker service is starting…";
    return;
  }
  enabled.checked = result.enabled;
  if (firstLoad) {
    backend.value = result.backendUrl;
    firstLoad = false;
  } else if (document.activeElement !== backend) {
    backend.value = result.backendUrl;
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
}

async function requestOrigin(url) {
  const parsed = new URL(url);
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
    return true;
  }
  return ext.permissions.request({
    origins: [`${parsed.protocol}//${parsed.host}/*`],
  });
}

enabled.addEventListener("change", async () => {
  await send({
    type: "liveit-settings",
    settings: { enabled: enabled.checked },
  });
  await refresh();
});

document.getElementById("preset-cloud").addEventListener("click", () => {
  backend.value = CLOUD_BACKEND;
  status.textContent = "Cloud preset filled in — press Save.";
});

document.getElementById("preset-local").addEventListener("click", () => {
  backend.value = LOCAL_BACKEND;
  status.textContent = "Local preset filled in — press Save.";
});

save.addEventListener("click", async () => {
  const clean = normalizeBackend(backend.value);
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Use an http:// or https:// address");
    }
    const granted = await requestOrigin(clean);
    if (!granted) {
      status.textContent = "Permission for that backend was not granted.";
      return;
    }
    await send({
      type: "liveit-settings",
      settings: { backendUrl: clean },
    });
    backend.value = clean;
    status.textContent = "Backend saved.";
    await refresh();
  } catch (error) {
    status.textContent = String(error?.message || error);
  }
});

test.addEventListener("click", async () => {
  const clean = normalizeBackend(backend.value);
  status.textContent = "Checking…";
  try {
    const response = await fetch(`${clean}/api/health`, {
      cache: "no-store",
      credentials: "omit",
    });
    if (!response.ok) {
      status.textContent = `Backend returned ${response.status}.`;
      return;
    }
    const payload = await response.json();
    status.textContent = `Connected · ${payload.app || "Liveit"} ${
      payload.version || ""
    }`.trim();
  } catch {
    status.textContent = "Could not reach the backend. Is it running?";
  }
});

sync.addEventListener("click", async () => {
  sync.disabled = true;
  status.textContent = "Syncing…";
  const result = await send({ type: "liveit-sync" });
  sync.disabled = false;
  if (!result) {
    status.textContent = "The tracker service is starting…";
  } else if (result.ok) {
    status.textContent = `Synced ${result.sites} sites · ${formatMinutes(
      result.minutes,
    )}.`;
  } else if (result.reason === "empty") {
    status.textContent = "Nothing tracked yet today.";
  } else if (result.reason === "disabled") {
    status.textContent = "Tracking is paused.";
  } else {
    status.textContent = `Sync failed: ${result.reason}`;
  }
  await refresh();
});

refresh();
setInterval(refresh, 3000);
