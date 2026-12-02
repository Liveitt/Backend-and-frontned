// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

const DEFAULT_BACKEND = "https://liveit.fastapicloud.dev";

const status = document.getElementById("status");
const total = document.getElementById("total");
const current = document.getElementById("current");
const range = document.getElementById("range");
const lastSync = document.getElementById("lastSync");
const dashboard = document.getElementById("dashboard");
const sync = document.getElementById("sync");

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

async function refresh() {
  const result = await send({ type: "liveit-status" });
  if (!result) {
    status.textContent = "The tracker service is starting…";
    return;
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
  } else {
    status.textContent = `Sync failed: ${result.reason}`;
  }
  await refresh();
});

refresh();
setInterval(refresh, 3000);
