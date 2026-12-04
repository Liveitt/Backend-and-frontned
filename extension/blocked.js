// `browser` in Firefox, `chrome` in Chrome/Edge — same promise API.
const ext = typeof browser !== "undefined" ? browser : chrome;

const params = new URLSearchParams(window.location.search);
const blockedDomain = (params.get("domain") || "").toLowerCase();
const initialLabel = params.get("label") || "Focus";
const initialEnds = Number(params.get("ends") || 0);

const domain = document.getElementById("domain");
const domainNote = document.getElementById("domainNote");
const label = document.getElementById("label");
const countdown = document.getElementById("countdown");
const allowed = document.getElementById("allowed");
const allowedCount = document.getElementById("allowedCount");
const dashboard = document.getElementById("dashboard");
const check = document.getElementById("check");

let focus = {
  active: true,
  label: initialLabel,
  endsAtEpochMs: initialEnds || null,
  allowedDomains: [],
  backendUrl: "https://liveit.fastapicloud.dev",
};

function send(message) {
  try {
    return ext.runtime.sendMessage(message);
  } catch {
    return Promise.resolve(null);
  }
}

function normalizeDomain(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .split(":")[0]
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

function domainMatches(host, candidate) {
  const clean = normalizeDomain(candidate);
  if (!clean || !host) return false;
  return host === clean || host.endsWith(`.${clean}`);
}

function remainingText() {
  if (!focus.endsAtEpochMs) return "Until you stop";
  const seconds = Math.max(0, Math.round((focus.endsAtEpochMs - Date.now()) / 1000));
  if (seconds <= 0) return "Ending…";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function urlForDomain(item) {
  return `${item === "localhost" ? "http" : "https"}://${item}`;
}

function renderAllowed() {
  allowed.replaceChildren();
  const domains = Array.isArray(focus.allowedDomains) ? focus.allowedDomains : [];
  allowedCount.textContent = `${domains.length} site${domains.length === 1 ? "" : "s"}`;
  if (domains.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No websites are exempt right now";
    allowed.appendChild(empty);
    return;
  }
  for (const item of domains) {
    const li = document.createElement("li");
    const link = document.createElement("a");
    link.href = urlForDomain(item);
    link.textContent = item;
    li.appendChild(link);
    allowed.appendChild(li);
  }
}

function render() {
  label.textContent = focus.label || "Focus";
  countdown.textContent = remainingText();
  dashboard.href = `${focus.backendUrl || "https://liveit.fastapicloud.dev"}/app/focus`;
  document.title = `Focus mode · ${blockedDomain || "Liveit"}`;
  domain.textContent = blockedDomain || "This site";
  domainNote.textContent = blockedDomain || "this site";
  renderAllowed();
}

async function refresh(force = false) {
  let result = null;
  try {
    result = await send({ type: "liveit-focus" });
  } catch {
    // The service worker can reject (or time out); keep the current view
    // instead of leaving "Check again" stuck on "Checking…".
    result = null;
  }
  if (result) focus = { ...focus, ...result };
  if (!focus.active) {
    if (blockedDomain) window.location.replace(urlForDomain(blockedDomain));
    return;
  }
  if (
    blockedDomain &&
    (focus.allowedDomains || []).some((item) =>
      domainMatches(blockedDomain, item),
    )
  ) {
    window.location.replace(urlForDomain(blockedDomain));
    return;
  }
  render();
  if (force) {
    check.disabled = false;
    check.textContent = "Check again";
  }
}

check.addEventListener("click", async () => {
  check.disabled = true;
  check.textContent = "Checking…";
  await refresh(true);
});

render();
refresh();
window.setInterval(() => {
  countdown.textContent = remainingText();
}, 1000);
window.setInterval(() => refresh(), 5000);
