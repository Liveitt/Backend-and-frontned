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

function formatMinutes(value) {
  const minutes = Math.max(0, Math.round(Number(value) || 0));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function dashboardFor(url) {
  try {
    return `${new URL(url).origin}/app/browser`;
  } catch {
    return "https://liveit.fastapicloud.dev/app/browser";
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

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    state.textContent = "starting";
    return;
  }
  state.textContent = result.focus?.active
    ? "focus mode"
    : result.enabled
      ? "tracking"
      : "paused";
  state.classList.toggle("paused", !result.enabled && !result.focus?.active);
  state.classList.toggle("focus", Boolean(result.focus?.active));
  total.textContent = formatMinutes(result.totalMinutes);
  totalSub.textContent = `browser time today · ${result.totalOpens ?? 0} visit${(result.totalOpens ?? 0) === 1 ? "" : "s"}`;
  current.textContent = result.current
    ? `${result.current.label} · ${result.current.category}`
    : "No active site";
  lastSync.textContent = result.lastSync
    ? `synced ${new Date(result.lastSync).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      })}`
    : "never synced";
  renderSites(result.sites || []);
  dashboard.href = dashboardFor(result.backendUrl);
}

sync.addEventListener("click", async () => {
  sync.disabled = true;
  const result = await send({ type: "liveit-sync" });
  sync.disabled = false;
  if (result?.ok) {
    await refresh();
  } else if (result?.reason === "empty") {
    lastSync.textContent = "nothing tracked yet";
  } else if (result?.reason === "disabled") {
    lastSync.textContent = "tracking is paused";
  } else if (result?.reason) {
    lastSync.textContent = `sync failed: ${result.reason}`;
  }
});

options.addEventListener("click", (event) => {
  event.preventDefault();
  ext.runtime.openOptionsPage();
});

refresh();
setInterval(refresh, 2500);
