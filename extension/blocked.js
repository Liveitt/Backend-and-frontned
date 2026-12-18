// `browser` in Firefox, `chrome` in Chrome/Edge — same promise API.
const ext = typeof browser !== "undefined" ? browser : chrome;

const params = new URLSearchParams(window.location.search);
const blockedDomain = (params.get("domain") || "").toLowerCase();
const initialLabel = params.get("label") || "Focus";
const initialEnds = Number(params.get("ends") || 0);
const returnUrl = params.get("return") || "";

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
  backendUrl: "https://liveit.site",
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
  // Refuse allowlist entries carrying a path/query (see background.js): without
  // this the blocked page would release a site the focus block still covers.
  const withoutScheme = String(candidate || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (/[/?#]/.test(withoutScheme)) return false;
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

const loopbackHosts = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);

function urlForDomain(item) {
  const host = String(item || "").toLowerCase();
  const loopback = loopbackHosts.has(host) || host.endsWith(".localhost");
  return `${loopback ? "http" : "https"}://${item}`;
}

/** Where to send the tab when the block lifts. */
function releaseUrl() {
  if (returnUrl && /^https?:/i.test(returnUrl)) return returnUrl;
  return blockedDomain ? urlForDomain(blockedDomain) : "";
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
  dashboard.href = `${focus.backendUrl || "https://liveit.site"}/app/focus`;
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
    const target = releaseUrl();
    if (target) window.location.replace(target);
    return;
  }
  if (
    blockedDomain &&
    (focus.allowedDomains || []).some((item) =>
      domainMatches(blockedDomain, item),
    )
  ) {
    const target = releaseUrl();
    if (target) window.location.replace(target);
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
  // The block's own deadline has passed. Release the tab immediately instead
  // of waiting on the once-a-minute alarm or the slow visibility poll:
  // background.js already treats a passed endsAtEpochMs as an inactive lock
  // (normalizeFocusLock), so holding the tab on "Ending…" would only disagree
  // with the extension and trap the person after their focus is over.
  if (focus.active && focus.endsAtEpochMs && Date.now() >= focus.endsAtEpochMs) {
    const target = releaseUrl();
    if (target) {
      window.location.replace(target);
      return;
    }
  }
  countdown.textContent = remainingText();
}, 1000);
// React to lock changes as they happen instead of force-fetching every 5 s
// from every open blocked tab (which stormed the backend and could apply a
// stale response). A slow poll is only a fallback while visible.
if (ext.storage?.onChanged) {
  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes["liveit:focus"]) return;
    const value = changes["liveit:focus"].newValue;
    if (!value) return;
    focus = { ...focus, ...value };
    if (!focus.active) {
      const target = releaseUrl();
      if (target) window.location.replace(target);
      return;
    }
    if (
      blockedDomain &&
      (focus.allowedDomains || []).some((item) =>
        domainMatches(blockedDomain, item),
      )
    ) {
      const target = releaseUrl();
      if (target) window.location.replace(target);
      return;
    }
    render();
  });
}
window.setInterval(() => {
  if (document.visibilityState === "visible") refresh();
}, 30_000);
