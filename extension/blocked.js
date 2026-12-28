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

const FOCUS_KEY = "liveit:focus";

let focus = {
  active: true,
  label: initialLabel,
  endsAtEpochMs: initialEnds || null,
  allowedDomains: [],
  backendUrl: "https://liveit.site",
};
// "loading" until the cached lock or a live reply provides the exemption
// list, so a newly opened tab never claims there are zero exemptions first.
let allowedStatus = "loading";
let refreshed = false;

function send(message) {
  try {
    return ext.runtime.sendMessage(message);
  } catch {
    return Promise.resolve(null);
  }
}

function normalizeDomain(value) {
  let domain = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0];
  if (domain.startsWith("[")) {
    const close = domain.indexOf("]");
    if (close !== -1) domain = domain.slice(0, close + 1);
  } else if (domain.indexOf(":") === domain.lastIndexOf(":")) {
    domain = domain.split(":")[0];
  }
  domain = domain
    .replace(/^\*\./, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  return domain === "::1" ? "[::1]" : domain;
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

function dashboardFor(url) {
  try {
    const parsed = new URL(url || "https://liveit.site");
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "https://liveit.site/app/focus";
    }
    return `${parsed.origin}/app/focus`;
  } catch {
    return "https://liveit.site/app/focus";
  }
}

function urlForDomain(item) {
  const raw = String(item || "").trim();
  if (!raw || /[\s/?#@\\]/.test(raw)) return "";
  const host = raw.toLowerCase().replace(/^\*\./, "");
  const loopback = loopbackHosts.has(host) || host.endsWith(".localhost");
  const authority = host === "::1" ? "[::1]" : host;
  try {
    const parsed = new URL(`${loopback ? "http" : "https"}://${authority}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || parsed.username || parsed.password) return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

/** Fallback origin used if the exact blocked URL was not retained. */
function releaseUrl() {
  if (returnUrl) {
    try {
      const parsed = new URL(returnUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      /* fall back to blockedDomain */
    }
  }
  return blockedDomain ? urlForDomain(blockedDomain) : "";
}

let releasing = false;

function normalizedHost(hostname) {
  const clean = String(hostname || "")
    .trim()
    .replace(/^www\./i, "")
    .replace(/\.+$/, "")
    .toLowerCase();
  return clean === "::1" ? "[::1]" : clean;
}

/** Exact URL the tab was on before focus replaced it, or the origin fallback. */
async function releaseTarget() {
  let tabId = null;
  try {
    const current = await ext.tabs?.getCurrent?.();
    tabId = current?.id ?? null;
  } catch {
    tabId = null;
  }
  try {
    const reply = await send({ type: "liveit-focus-resume", tabId });
    const raw = typeof reply === "string" ? reply : reply?.url;
    if (raw) {
      const parsed = new URL(raw);
      const expectedHost = blockedDomain ? normalizedHost(blockedDomain) : "";
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname &&
        !parsed.username &&
        !parsed.password &&
        (!expectedHost || normalizedHost(parsed.hostname) === expectedHost)
      ) {
        return parsed.href;
      }
    }
  } catch {
    /* fall back to the origin */
  }
  return releaseUrl();
}

async function releaseTab() {
  if (releasing) return true;
  releasing = true;
  const target = await releaseTarget();
  if (target) {
    window.location.replace(target);
    return true;
  }
  releasing = false;
  return false;
}

function renderAllowed() {
  allowed.replaceChildren();
  if (allowedStatus === "loading") {
    allowedCount.textContent = "Loading…";
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "Loading exemptions…";
    allowed.appendChild(empty);
    return;
  }
  if (allowedStatus === "error") {
    allowedCount.textContent = "Unavailable";
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "Exemptions unavailable right now";
    allowed.appendChild(empty);
    return;
  }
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
    const href = urlForDomain(item);
    if (!href) continue;
    const li = document.createElement("li");
    const link = document.createElement("a");
    link.href = href;
    link.textContent = item;
    link.title = item;
    li.appendChild(link);
    allowed.appendChild(li);
  }
}

function render() {
  label.textContent = focus.label || "Focus";
  label.title = focus.label || "Focus";
  countdown.textContent = remainingText();
  dashboard.href = dashboardFor(focus.backendUrl);
  document.title = `Focus mode · ${blockedDomain || "Liveit"}`;
  domain.textContent = blockedDomain || "This site";
  domain.title = blockedDomain || "This site";
  domainNote.textContent = blockedDomain || "this site";
  domainNote.title = blockedDomain || "this site";
  renderAllowed();
}

// Paint the lock the extension already cached before waiting on any network
// reply. Every blocked tab then opens with the same exemptions and dashboard
// link instead of showing a transient "0 sites" state.
async function seedFromCache() {
  try {
    const stored = await ext.storage?.local?.get?.(FOCUS_KEY);
    const cached = stored?.[FOCUS_KEY];
    if (refreshed || !cached || !cached.active) return;
    focus = { ...focus, ...cached };
    allowedStatus = "ready";
    render();
  } catch {
    /* storage unavailable: the live refresh below still runs */
  }
}

async function refresh(force = false) {
  let result = null;
  try {
    result = await send({ type: "liveit-focus", force });
  } catch {
    // The service worker can reject (or time out); keep the current view
    // instead of leaving "Check again" stuck on "Checking…".
    result = null;
  }
  refreshed = true;
  if (result) {
    focus = { ...focus, ...result };
    allowedStatus = "ready";
  } else if (allowedStatus !== "ready") {
    allowedStatus = "error";
  }
  if (!focus.active) {
    if (await releaseTab()) return;
  }
  if (
    blockedDomain &&
    (focus.allowedDomains || []).some((item) =>
      domainMatches(blockedDomain, item),
    )
  ) {
    if (await releaseTab()) return;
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
seedFromCache().finally(() => refresh());
window.setInterval(async () => {
  // The block's own deadline has passed. Release the tab immediately instead
  // of waiting on the once-a-minute alarm or the slow visibility poll:
  // background.js already treats a passed endsAtEpochMs as an inactive lock
  // (normalizeFocusLock), so holding the tab on "Ending…" would only disagree
  // with the extension and trap the person after their focus is over.
  if (focus.active && focus.endsAtEpochMs && Date.now() >= focus.endsAtEpochMs) {
    if (await releaseTab()) return;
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
    refreshed = true;
    focus = { ...focus, ...value };
    allowedStatus = "ready";
    if (!focus.active) {
      void releaseTab();
      return;
    }
    if (
      blockedDomain &&
      (focus.allowedDomains || []).some((item) =>
        domainMatches(blockedDomain, item),
      )
    ) {
      void releaseTab();
      return;
    }
    render();
  });
}
window.setInterval(() => {
  if (document.visibilityState === "visible") refresh();
}, 30_000);
