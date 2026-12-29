// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;
const state = document.getElementById("state");
const total = document.getElementById("total");
const totalSub = document.getElementById("totalSub");
const current = document.getElementById("current");
const sites = document.getElementById("sites");
const lastSync = document.getElementById("lastSync");
const sync = document.getElementById("sync");
const options = document.getElementById("options");
const dashboard = document.getElementById("dashboard");
const updateNotice = document.getElementById("updateNotice");
const applyUpdate = document.getElementById("applyUpdate");
const focusEmergency = document.getElementById("focusEmergency");
const focusTimeLeft = document.getElementById("focusTimeLeft");
const stopFocus = document.getElementById("stopFocus");

// Short-lived notices that must survive the 2.5s refresh poll.
let focusNotice = "";
let focusNoticeUntil = 0;
let syncNotice = "";
let syncNoticeUntil = 0;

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
      return "https://liveit.site/app/browser";
    }
    return `${parsed.origin}/app/browser`;
  } catch {
    return "https://liveit.site/app/browser";
  }
}

async function send(message) {
  try {
    return await ext.runtime.sendMessage(message);
  } catch {
    return null;
  }
}

function renderSites(items) {
  sites.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No sites tracked yet today.";
    sites.appendChild(empty);
    return;
  }
  const max = Math.max(1, ...items.map((item) => item.minutes));
  for (const item of items) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = item.label || item.domain;
    const bar = document.createElement("span");
    bar.className = "bar";
    const fill = document.createElement("i");
    fill.style.width = `${Math.max(4, (item.minutes / max) * 100)}%`;
    bar.appendChild(fill);
    const time = document.createElement("span");
    time.className = "time";
    const visits = item.opens || 0;
    time.textContent = `${formatMinutes(item.minutes)} · ${visits} visit${visits === 1 ? "" : "s"}`;
    row.append(name, bar, time);
    sites.appendChild(row);
  }
}

function formatTimeLeft(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    state.textContent = "starting";
    return;
  }
  
  const focusActive = Boolean(result.focus?.active);
  state.textContent = focusActive ? "focus mode" : "tracking";
  state.classList.toggle("focus", focusActive);
  
  // Show/hide emergency focus exit
  const focusNoticeActive = focusNotice && Date.now() < focusNoticeUntil;
  if (focusActive || focusNoticeActive) {
    focusEmergency.style.display = "block";
    if (focusNoticeActive) {
      focusTimeLeft.textContent = focusNotice;
    } else {
      const remaining = result.focus?.remainingSeconds || 0;
      focusTimeLeft.textContent = `${formatTimeLeft(remaining)} remaining`;
    }
  } else {
    focusNotice = "";
    focusEmergency.style.display = "none";
  }
  
  total.textContent = formatMinutes(result.totalMinutes);
  totalSub.textContent = `browser time today · ${result.totalOpens ?? 0} visit${(result.totalOpens ?? 0) === 1 ? "" : "s"}`;
  current.textContent = result.current
    ? `${result.current.label} · ${result.current.category}`
    : "No active site";
  const syncNoticeActive = syncNotice && Date.now() < syncNoticeUntil;
  if (!syncNoticeActive) syncNotice = "";
  lastSync.textContent = syncNoticeActive
    ? syncNotice
    : !result.tokenSet
      ? "open dashboard to connect"
      : result.lastSync
        ? `synced ${new Date(result.lastSync).toLocaleTimeString("en-US", {
            hour: "2-digit",
            minute: "2-digit",
          })}`
        : "never synced";
  renderSites(result.sites || []);
  dashboard.href = dashboardFor(result.backendUrl);
  // Never offer a manual restart while focus blocks are active; the worker
  // also rejects it, and the notice returns once focus ends.
  updateNotice.style.display =
    result.updateReady && !focusActive ? "flex" : "none";
}

sync.addEventListener("click", async () => {
  sync.disabled = true;
  const result = await send({ type: "liveit-sync" });
  sync.disabled = false;
  const showSyncNotice = (text) => {
    syncNotice = text;
    syncNoticeUntil = Date.now() + 8000;
    lastSync.textContent = text;
  };
  if (result?.ok) {
    syncNotice = "";
    await refresh();
  } else if (result?.reason === "empty") {
    showSyncNotice("nothing tracked yet");
  } else if (result?.reason === "missing-token") {
    syncNotice = "";
    await refresh();
  } else if (result?.reason) {
    showSyncNotice(`sync failed: ${result.reason}`);
  }
});

applyUpdate.addEventListener("click", async () => {
  applyUpdate.disabled = true;
  applyUpdate.textContent = "Updating…";
  const result = await send({ type: "liveit-apply-update" });
  if (!result?.ok) {
    applyUpdate.disabled = false;
    applyUpdate.textContent = "Restart to update";
  }
  await refresh();
});

options.addEventListener("click", (event) => {
  event.preventDefault();
  ext.runtime.openOptionsPage();
});

stopFocus.addEventListener("click", async () => {
  stopFocus.disabled = true;
  stopFocus.textContent = "Stopping...";
  const result = await send({ type: "liveit-stop-focus" });
  stopFocus.disabled = false;
  stopFocus.textContent = "Stop focus now";
  if (!result?.ok) {
    focusNotice =
      "Stopped in this browser — server didn't confirm. Retry or use the dashboard.";
    focusNoticeUntil = Date.now() + 10_000;
  } else {
    focusNotice = "";
  }
  await refresh();
});

refresh();
setInterval(refresh, 2500);
