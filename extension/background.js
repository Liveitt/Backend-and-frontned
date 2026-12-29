/*
 * Liveit Browser Tracker
 *
 * Counts only the active browser tab, by hostname, and syncs a cumulative
 * daily aggregate to the user's own Liveit backend. Tracking records never
 * include page content, full URLs, paths or form data. Focus mode does
 * inspect tab URLs to enforce the block and briefly keeps the blocked tab's
 * exact URL in browser session memory so it can be restored when focus ends.
 */

// `browser` in Firefox, `chrome` in Chrome/Edge — same promise API.
const ext = typeof browser !== "undefined" ? browser : chrome;

const SETTINGS_KEY = "liveit:settings";
const DEVICE_KEY = "liveit:deviceId";
const CURRENT_KEY = "liveit:current";
const DAY_PREFIX = "liveit:day:";
const TICK_ALARM = "liveit:tick";
const SYNC_ALARM = "liveit:sync";
const FOCUS_ALARM = "liveit:focus";
const UPDATE_ALARM = "liveit:update";
const UPDATE_READY_KEY = "liveit:updateReady";
const DATA_OWNER_KEY = "liveit:dataOwner";
const FOCUS_KEY = "liveit:focus";
const FOCUS_RESUME_PREFIX = "liveit:focusResume:";
const focusResumeMemory = new Map();
const FOCUS_CACHE_MS = 5_000;
const STATUS_FOCUS_REFRESH_MS = 15_000;
const DEFAULT_BACKEND = "https://liveit.site";
const SKIP_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "[::1]",
]);

/**
 * Loopback hosts, including the `*.localhost` names Chrome and Firefox
 * resolve to the local machine. They are skipped by the tracker (a local
 * dev server is not "browsing") but must NOT be skipped by the focus
 * lock: anyone running a local server could otherwise browse it freely
 * during a block. The dashboard's own loopback origin is exempted by
 * port in focusAllows().
 */
function isLoopbackHost(host) {
  return Boolean(host) && (SKIP_HOSTS.has(host) || host.endsWith(".localhost"));
}

// Input-idle is not "away": reading an article or watching a video can
// go minutes without a keystroke. The old 60-second window stopped the
// counter after the first minute of passive use, so recorded site time
// was far below what was actually spent in the browser. Count through
// idle for this long, then stop — a forgotten browser still stops
// within a quarter of an hour.
const IDLE_WINDOW_SECONDS = 900;

const CATEGORIES = [
  [
    "Social",
    [
      "twitter.com",
      "x.com",
      "facebook.com",
      "instagram.com",
      "reddit.com",
      "linkedin.com",
      "tiktok.com",
      "snapchat.com",
      "discord.com",
      "pinterest.com",
      "tumblr.com",
      "threads.net",
    ],
  ],
  [
    "Work",
    [
      "github.com",
      "gitlab.com",
      "bitbucket.org",
      "notion.so",
      "linear.app",
      "atlassian.net",
      "jira.com",
      "slack.com",
      "figma.com",
      "vercel.com",
      "netlify.app",
      "stackoverflow.com",
      "docs.google.com",
      "drive.google.com",
      "mail.google.com",
      "calendar.google.com",
      "outlook.com",
      "teams.microsoft.com",
      "aws.amazon.com",
      "console.cloud.google.com",
      "cloud.google.com",
      "developer.mozilla.org",
      "docs.python.org",
      "npmjs.com",
      "pypi.org",
    ],
  ],
  [
    "Entertainment",
    [
      "youtube.com",
      "netflix.com",
      "twitch.tv",
      "spotify.com",
      "hulu.com",
      "disneyplus.com",
      "primevideo.com",
      "max.com",
      "soundcloud.com",
    ],
  ],
  [
    "Learning",
    [
      "wikipedia.org",
      "medium.com",
      "substack.com",
      "coursera.org",
      "udemy.com",
      "khanacademy.org",
      "arxiv.org",
    ],
  ],
];

const LABELS = {
  "github.com": "GitHub",
  "gitlab.com": "GitLab",
  "youtube.com": "YouTube",
  "x.com": "X",
  "twitter.com": "X",
  "reddit.com": "Reddit",
  "notion.so": "Notion",
  "figma.com": "Figma",
  "slack.com": "Slack",
  "linear.app": "Linear",
  "atlassian.net": "Atlassian",
  "jira.com": "Jira",
  "docs.google.com": "Google Docs",
  "drive.google.com": "Google Drive",
  "mail.google.com": "Gmail",
  "calendar.google.com": "Google Calendar",
  "stackoverflow.com": "Stack Overflow",
  "developer.mozilla.org": "MDN",
  "wikipedia.org": "Wikipedia",
  "medium.com": "Medium",
  "substack.com": "Substack",
  "netflix.com": "Netflix",
  "spotify.com": "Spotify",
  "twitch.tv": "Twitch",
  "amazon.com": "Amazon",
  "aws.amazon.com": "AWS",
  "vercel.com": "Vercel",
  "linkedin.com": "LinkedIn",
  "instagram.com": "Instagram",
  "facebook.com": "Facebook",
  "tiktok.com": "TikTok",
  "discord.com": "Discord",
  "chatgpt.com": "ChatGPT",
  "claude.ai": "Claude",
  "gemini.google.com": "Gemini",
  "google.com": "Google",
};

function dayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Session timestamps carry their local UTC offset (e.g. 2026-11-01T23:30:00+05:30).
 *
 * Naive local wall-clock strings lost the offset, so at a DST fall-back a
 * valid session could serialise with end < start and be dropped, and at
 * spring-forward an extra wall-clock hour leaked into the hourly stats.
 * The backend normalises offset-aware values to server-local time.
 */
function localIso(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, "0");
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  );
}

function normalizeStoredSessions(sessions) {
  if (!Array.isArray(sessions)) return;
  for (const session of sessions) {
    if (typeof session.start === "string" && session.start.endsWith("Z")) {
      const parsed = Date.parse(session.start);
      if (Number.isFinite(parsed)) session.start = localIso(parsed);
    }
    if (typeof session.end === "string" && session.end.endsWith("Z")) {
      const parsed = Date.parse(session.end);
      if (Number.isFinite(parsed)) session.end = localIso(parsed);
    }
  }
}

function normalizeBackend(value) {
  const raw = String(value || DEFAULT_BACKEND).trim() || DEFAULT_BACKEND;
  // Only a real http(s) origin: a pasted javascript:/data: value must never
  // become a link target in the extension's pages, and a path/query on the
  // origin would corrupt every API URL and the blocked page's dashboard link.
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_BACKEND;
    }
    if (!parsed.hostname) return DEFAULT_BACKEND;
    return parsed.origin;
  } catch {
    return DEFAULT_BACKEND;
  }
}

function parseDataOwner(value) {
  if (!value) return null;
  if (typeof value === "string") {
    return { account: value.trim(), tokenTag: null, backendUrl: "" };
  }
  if (typeof value === "object") {
    return {
      account: String(value.account || "").trim(),
      tokenTag: value.tokenTag ? String(value.tokenTag) : null,
      backendUrl: String(value.backendUrl || "").trim(),
    };
  }
  return null;
}

function tokenTag(token) {
  return String(token || "").slice(-8);
}

function hostOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname
      .replace(/^www\./i, "")
      .replace(/\.+$/, "")
      .toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Resolve `view-source:https://…` to the inner HTTP(S) URL before focus
 * enforcement. Browsers fetch the inner page from the network, so letting the
 * wrapper pass because its own scheme is not http(s) would bypass focus mode.
 */
function focusTargetUrl(url) {
  const raw = String(url || "");
  if (/^view-source:/i.test(raw)) {
    const inner = raw.replace(/^view-source:/i, "");
    try {
      const parsed = new URL(inner);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
    } catch {
      /* fall through to the original URL */
    }
  }
  return raw;
}

function categoryFor(host) {
  for (const [category, domains] of CATEGORIES) {
    if (domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      return category;
    }
  }
  return "Browsing";
}

function labelFor(host) {
  return LABELS[host] || host;
}

async function getSettings() {
  const stored = await ext.storage.local.get(SETTINGS_KEY);
  const value = stored[SETTINGS_KEY] || {};
  return {
    backendUrl: normalizeBackend(value.backendUrl || DEFAULT_BACKEND),
    token: String(value.token || "").trim(),
    account: String(value.account || "").trim(),
    // Store updates arrive automatically. This controls whether a ready
    // update is applied immediately (after saving time) or waits for the
    // person to press "Restart to update".
    autoUpdate: value.autoUpdate !== false,
  };
}

async function setSettings(partial) {
  // Serialise read-modify-write cycles: the pair handler, the 401 clear and
  // the options page can otherwise overwrite each other's updates.
  const run = settingsChain.then(async () => {
    const current = await getSettings();
    const next = { ...current, ...partial };
    next.backendUrl = normalizeBackend(next.backendUrl);
    next.token = String(next.token || "").trim();
    next.account = String(next.account || "").trim();
    await ext.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
  });
  settingsChain = run.catch(() => undefined);
  return run;
}

let settingsChain = Promise.resolve();

async function clearTokenIfMatches(expectedToken) {
  // Compare-and-clear inside settingsChain so a stale 401/403 from an old
  // sync can never wipe a fresh token that liveit-pair saved meanwhile.
  const run = settingsChain.then(async () => {
    const current = await getSettings();
    if (!current.token || current.token !== expectedToken) return false;
    const next = { ...current, token: "", account: "" };
    await ext.storage.local.set({ [SETTINGS_KEY]: next });
    return true;
  });
  settingsChain = run.catch(() => undefined);
  return run;
}

let deviceIdTask = null;

async function getDeviceId() {
  // One in-flight read/generate/write shared by every caller. Two concurrent
  // calls used to mint two different UUIDs for the same token, which the
  // backend treats as token theft and answers with a full account lockdown.
  if (!deviceIdTask) {
    deviceIdTask = (async () => {
      const stored = await ext.storage.local.get(DEVICE_KEY);
      if (stored[DEVICE_KEY]) return stored[DEVICE_KEY];
      const value = crypto.randomUUID();
      await ext.storage.local.set({ [DEVICE_KEY]: value });
      return value;
    })();
    // Never memoise a failure: one storage error would otherwise make
    // every later sync and focus refresh fail until the worker restarts.
    deviceIdTask.catch(() => {
      deviceIdTask = null;
    });
  }
  return deviceIdTask;
}

function authHeaders(settings, deviceId, extra = {}) {
  const headers = { ...extra };
  if (settings.token) headers["X-Liveit-Token"] = settings.token;
  if (deviceId) headers["X-Liveit-Device"] = deviceId;
  return headers;
}

/**
 * A fetch without a deadline can hang forever on a half-open connection. That
 * used to leave the in-flight sync promise unresolved, which blocked every
 * later sync behind it. Always fail after a bounded wait instead.
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    // Read the body while the abort timer still protects us: resolving on
    // headers alone let a stalled body hang sync/focus forever.
    const bodyText = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      text: async () => bodyText,
      json: async () => (bodyText ? JSON.parse(bodyText) : null),
    };
  } finally {
    clearTimeout(timer);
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

function domainMatches(host, allowed) {
  const clean = normalizeDomain(allowed);
  if (!clean || !host) return false;
  // A raw entry that still contains a path/query/fragment after the scheme
  // ("github.com/other-user") is a malformed domain exemption. normalizeDomain
  // has already collapsed it to "github.com", which would exempt the ENTIRE
  // domain — a fail-open that exposes far more than the user intended. Refuse
  // it instead of silently widening; a bare host (or *.host) still matches.
  const withoutScheme = String(allowed || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (/[/?#]/.test(withoutScheme)) return false;
  return host === clean || host.endsWith(`.${clean}`);
}

function isDashboardHost(host, settings) {
  const backendHost = hostOf(settings.backendUrl);
  // Exact host, not a suffix match: the bridge treats other *.liveit.site
  // subdomains as untrusted foreign tenants, so a suffix match here would let
  // any of them slip past focus blocking and escape tracking. hostOf() already
  // lowercases and strips a leading www and the scheme/port, so the dashboard
  // itself still matches while evil.liveit.site does not.
  return Boolean(backendHost && host === backendHost);
}

/**
 * A lock whose deadline has passed is not active, whatever the cache says.
 *
 * Refreshing fails whenever the backend is unreachable, and a failed
 * refresh keeps the previous payload verbatim — without this check a lock
 * that expired while the laptop was offline would keep every site blocked
 * forever, with the blocked page's countdown stuck on "Ending…".
 */
function normalizeFocusLock(focus) {
  if (!focus) return focus;
  if (
    focus.active &&
    focus.endsAtEpochMs &&
    focus.endsAtEpochMs <= Date.now()
  ) {
    return { ...focus, active: false };
  }
  return focus;
}

let focusFetchTask = null;
// Bumped whenever the local lock is changed outside a fetch (stop, unpair,
// re-pair). A refresh that started before the change carries the old epoch
// and discards its answer instead of writing a stale active lock back.
let focusEpoch = 0;

function invalidateFocusRefresh() {
  focusEpoch += 1;
  focusFetchTask = null;
}

async function refreshFocusLock() {
  // Coalesce every caller (alarm, popup, blocked pages) into one request so a
  // slow response cannot land out of order and re-block a stopped focus.
  if (!focusFetchTask) {
    const epoch = focusEpoch;
    const task = refreshFocusLockInner(epoch).finally(() => {
      if (focusFetchTask === task) focusFetchTask = null;
    });
    focusFetchTask = task;
  }
  return focusFetchTask;
}

async function refreshFocusLockInner(epoch) {
  const settings = await getSettings();
  const stored = await ext.storage.local.get(FOCUS_KEY);
  const previous = stored[FOCUS_KEY] || null;
  if (!settings.token) {
    // Unpaired copies must not poll the focus endpoint every minute, and a
    // previous lock cannot be enforced without a session.
    const off = normalizeFocusLock({
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: settings.backendUrl,
      fetchedAt: Date.now(),
    });
    if (epoch !== focusEpoch) {
      const latest = await ext.storage.local.get(FOCUS_KEY);
      return normalizeFocusLock(latest[FOCUS_KEY] || null);
    }
    await ext.storage.local.set({ [FOCUS_KEY]: off });
    return off;
  }
  let next = {
    active: false,
    label: "Focus",
    endsAtEpochMs: null,
    allowedDomains: [],
    backendUrl: settings.backendUrl,
    fetchedAt: Date.now(),
  };
  try {
    const deviceId = await getDeviceId();
    const response = await fetchWithTimeout(
      `${settings.backendUrl}/api/focus/lock`,
      {
        cache: "no-store",
        credentials: "omit",
        headers: authHeaders(settings, deviceId),
      },
      10_000,
    );
    if (response.ok) {
      const payload = await response.json();
      // Prefer the server's relative remaining time for the local deadline:
      // device and server clocks can differ, and comparing `Date.now()` with
      // the server's absolute `ends_at_epoch_ms` released (or extended) the
      // block by the clock skew on every refresh. Older payloads without
      // `remaining_seconds` keep using the absolute deadline.
      const remaining = payload.remaining_seconds;
      const hasRemaining =
        typeof remaining === "number" && Number.isFinite(remaining);
      const localDeadline = payload.active && hasRemaining
        ? Date.now() + Math.round(Math.max(0, remaining) * 1000)
        : null;
      next = {
        active: Boolean(payload.active),
        label: payload.label || "Focus",
        endsAtEpochMs: localDeadline ?? (payload.ends_at_epoch_ms || null),
        allowedDomains: Array.isArray(payload.allowed_domains)
          ? payload.allowed_domains
          : [],
        backendUrl: settings.backendUrl,
        fetchedAt: Date.now(),
      };
    } else if (response.status === 401) {
      // The token is invalid/rotated: release the block so the user is not
      // trapped, clear the dead token atomically so the dashboard re-pairs,
      // and drop cached cross-device summaries and ephemeral resume URLs.
      // Any other 4xx/5xx (a proxy, a WAF, a backend hiccup) must not drop
      // an active block.
      if (await clearTokenIfMatches(settings.token)) {
        await clearAllFocusResumes();
        await clearDaySummaries();
        void updateBadge().catch(() => {});
      }
      next = {
        active: false,
        label: "Focus",
        endsAtEpochMs: null,
        allowedDomains: [],
        backendUrl: settings.backendUrl,
        fetchedAt: Date.now(),
      };
    } else if (previous) {
      next = { ...previous, fetchedAt: Date.now() };
    }
  } catch {
    if (previous) next = { ...previous, fetchedAt: Date.now() };
  }
  next = normalizeFocusLock(next);
  if (epoch !== focusEpoch) {
    // The lock was stopped, unpaired or re-paired while this request was in
    // flight. Its answer describes the old state and must not re-block.
    const latest = await ext.storage.local.get(FOCUS_KEY);
    return normalizeFocusLock(latest[FOCUS_KEY] || null);
  }
  await ext.storage.local.set({ [FOCUS_KEY]: next });
  return next;
}

async function peekFocusLock() {
  // Cache-only read: never waits on the network, so tab accounting and
  // navigation blocking are not stalled behind a focus refresh.
  const stored = await ext.storage.local.get(FOCUS_KEY);
  return normalizeFocusLock(stored[FOCUS_KEY]);
}

async function clearFocusLock() {
  const settings = await getSettings();
  invalidateFocusRefresh();
  await ext.storage.local.set({
    [FOCUS_KEY]: normalizeFocusLock({
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: settings.backendUrl,
      fetchedAt: Date.now(),
    }),
  });
}

async function getFocusLock(force = false) {
  const stored = await ext.storage.local.get(FOCUS_KEY);
  const value = normalizeFocusLock(stored[FOCUS_KEY]);
  if (!force && value && Date.now() - (value.fetchedAt || 0) < FOCUS_CACHE_MS) {
    return value;
  }
  return refreshFocusLock();
}

function focusAllows(host, focus, settings, url) {
  if (!focus?.active) return true;
  if (url && isLoopbackHost(host)) {
    // The dashboard may be opened through any loopback alias (localhost,
    // 127.0.0.1, [::1]) while the paired backendUrl names another one.
    // Exempt a loopback target only when the backend is also on loopback
    // and serves that same port, so any other local server (even on the same
    // loopback hostname like localhost:5173) stays blocked unless allowlisted.
    if (isLoopbackHost(hostOf(settings.backendUrl))) {
      try {
        const target = new URL(url);
        const backend = new URL(settings.backendUrl);
        const portOf = (parsed) =>
          parsed.port || (parsed.protocol === "https:" ? "443" : "80");
        if (portOf(target) === portOf(backend)) return true;
      } catch {
        /* fall through to the allowlist */
      }
    }
  } else if (isDashboardHost(host, settings)) {
    return true;
  }
  return (focus.allowedDomains || []).some((domain) =>
    domainMatches(host, domain),
  );
}

function isExtensionUrl(url) {
  try {
    return String(url || "").startsWith(ext.runtime.getURL(""));
  } catch {
    return false;
  }
}

function isFocusBlockedPageUrl(url) {
  try {
    return String(url || "").startsWith(ext.runtime.getURL("blocked.html"));
  } catch {
    return false;
  }
}

const MAX_FOCUS_RESUME_URL_LENGTH = 8192;

function normalizeFocusResumeUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname || parsed.username || parsed.password) return "";
    if (parsed.href.length > MAX_FOCUS_RESUME_URL_LENGTH) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

/**
 * Remember the exact page a tab was on before focus replaced it so closing
 * focus returns to that path/query instead of the site root. The URL lives
 * only in session memory (never local storage or any network request) and is
 * removed as soon as the tab is released, navigates away, or closes.
 */
async function rememberFocusResume(tabId, url) {
  if (tabId == null) return;
  const safe = normalizeFocusResumeUrl(url);
  if (!safe) return;
  focusResumeMemory.set(tabId, safe);
  try {
    await ext.storage?.session?.set?.({
      [`${FOCUS_RESUME_PREFIX}${tabId}`]: safe,
    });
  } catch {
    /* session storage unavailable: the in-memory copy still works */
  }
}

async function readFocusResume(tabId) {
  if (tabId == null) return "";
  let value = focusResumeMemory.get(tabId) || "";
  if (!value) {
    try {
      const key = `${FOCUS_RESUME_PREFIX}${tabId}`;
      const stored = await ext.storage?.session?.get?.(key);
      value = stored?.[key] || "";
    } catch {
      value = "";
    }
  }
  return normalizeFocusResumeUrl(value);
}

async function forgetFocusResume(tabId) {
  if (tabId == null) return;
  focusResumeMemory.delete(tabId);
  try {
    await ext.storage?.session?.remove?.(`${FOCUS_RESUME_PREFIX}${tabId}`);
  } catch {
    /* session storage unavailable */
  }
}

async function clearAllFocusResumes() {
  focusResumeMemory.clear();
  try {
    const all = await ext.storage?.session?.get?.(null);
    if (all && typeof all === "object") {
      const keys = Object.keys(all).filter((key) =>
        key.startsWith(FOCUS_RESUME_PREFIX),
      );
      if (keys.length) await ext.storage?.session?.remove?.(keys);
    }
  } catch {
    /* session storage unavailable */
  }
}

async function pruneFocusResumes() {
  try {
    const tabs = await ext.tabs.query({});
    const blockedTabIds = new Set();
    for (const tab of tabs || []) {
      if (
        tab?.id != null &&
        (isFocusBlockedPageUrl(tab.url || "") ||
          isFocusBlockedPageUrl(tab.pendingUrl || ""))
      ) {
        blockedTabIds.add(tab.id);
      }
    }
    for (const tabId of [...focusResumeMemory.keys()]) {
      if (!blockedTabIds.has(tabId)) focusResumeMemory.delete(tabId);
    }
    const all = await ext.storage?.session?.get?.(null);
    if (all && typeof all === "object") {
      const remove = Object.keys(all).filter((key) => {
        if (!key.startsWith(FOCUS_RESUME_PREFIX)) return false;
        const id = Number(key.slice(FOCUS_RESUME_PREFIX.length));
        return !Number.isInteger(id) || !blockedTabIds.has(id);
      });
      if (remove.length) await ext.storage?.session?.remove?.(remove);
    }
  } catch {
    /* session storage or tabs API unavailable */
  }
}

async function takeFocusResume(tabId, expectedDomain = "") {
  const value = await readFocusResume(tabId);
  if (!value) return "";
  if (expectedDomain && hostOf(value) !== expectedDomain) {
    return "";
  }
  await forgetFocusResume(tabId);
  return value;
}

async function moveFocusResume(fromTabId, toTabId) {
  if (fromTabId == null || toTabId == null || fromTabId === toTabId) return;
  const value = await takeFocusResume(fromTabId);
  if (value) await rememberFocusResume(toTabId, value);
}

function focusBlockUrl(host, focus, originalUrl) {
  const url = new URL(ext.runtime.getURL("blocked.html"));
  url.searchParams.set("domain", host);
  url.searchParams.set("label", focus.label || "Focus");
  if (focus.endsAtEpochMs) {
    url.searchParams.set("ends", String(focus.endsAtEpochMs));
  }
  // Remember only the scheme and host so releasing the tab restores the right
  // scheme and port. The path and query stay out of the blocked page URL; the
  // exact URL is retained only in ephemeral session memory for the resume.
  if (originalUrl && /^https?:/i.test(originalUrl)) {
    try {
      url.searchParams.set("return", new URL(originalUrl).origin);
    } catch {
      /* ignore malformed URL */
    }
  }
  return url.toString();
}

async function isTrackedActiveTab(tab) {
  if (!tab?.active) return false;
  try {
    const [active] = await ext.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    return Boolean(active && active.id === tab.id);
  } catch {
    return true;
  }
}

async function blockTab(tabId, host, focus, originalUrl) {
  if (tabId == null) return;
  await rememberFocusResume(tabId, originalUrl);
  try {
    await ext.tabs.update(tabId, {
      url: focusBlockUrl(host, focus, originalUrl),
    });
  } catch (error) {
    await forgetFocusResume(tabId);
    throw error;
  }
}

async function enforceFocus(tabId, url) {
  if (!url || isExtensionUrl(url)) return false;
  const targetUrl = focusTargetUrl(url);
  const host = hostOf(targetUrl);
  // Non-http(s) schemes have no hostname to show on the blocked page or
  // to match against the allowlist, and the browser refuses to navigate
  // chrome:// pages to extension pages at all — they pass through.
  // Loopback hosts are enforced like any other host below; the tracker's
  // skip list must never become a focus-lock bypass.
  if (!host) {
    await forgetFocusResume(tabId);
    return false;
  }
  const [settings, focus] = await Promise.all([getSettings(), peekFocusLock()]);
  if (!focus?.active || focusAllows(host, focus, settings, targetUrl)) {
    await forgetFocusResume(tabId);
    return false;
  }
  let tab = null;
  try {
    tab = await ext.tabs.get(tabId);
  } catch {
    tab = null;
  }
  // A background tab in another window also reports active=true; flushing
  // for it closed the session of the site the person was actually viewing.
  if (await isTrackedActiveTab(tab)) await flush();
  await blockTab(tabId, host, focus, targetUrl);
  return true;
}

/**
 * Tab and navigation events arrive outside the tracking queue, but the
 * flush before a block must run inside it: an out-of-queue flush could
 * clear `current` while a queued tick was writing it back, resurrecting
 * a session that had already been counted.
 */
function enforceFocusQueued(tabId, url) {
  return enqueue(() => enforceFocus(tabId, url));
}

async function enforceAllOpenTabs() {
  // Enforce every open tab, not only the active one: already-open background
  // tabs and secondary windows kept playing/loading blocked sites until touched.
  const tabs = await ext.tabs.query({});
  for (const tab of tabs || []) {
    const url = tab?.pendingUrl || tab?.url;
    if (tab?.id != null && url) {
      try {
        await enforceFocus(tab.id, url);
      } catch {
        /* tab closed or cannot be updated; keep enforcing remaining tabs */
      }
    }
  }
}

async function readCurrent() {
  const stored = await ext.storage.local.get(CURRENT_KEY);
  return stored[CURRENT_KEY] || null;
}

async function writeCurrent(value) {
  if (value) {
    await ext.storage.local.set({ [CURRENT_KEY]: value });
  } else {
    await ext.storage.local.remove(CURRENT_KEY);
  }
}

async function readDay(day) {
  const key = `${DAY_PREFIX}${day}`;
  const stored = await ext.storage.local.get(key);
  const value = stored[key] || { day, sites: {}, sessions: [], lastSync: 0 };
  // Older builds stored UTC ISO strings. Convert them so historical hour
  // charts keep matching the user's local clock.
  normalizeStoredSessions(value.sessions);
  return value;
}

async function writeDay(day, value) {
  await ext.storage.local.set({ [`${DAY_PREFIX}${day}`]: value });
}

// Every read-modify-write of a day record goes through this chain. The
// sync stamps `lastSync` and flush() adds minutes; two independent
// get/set pairs could interleave and silently drop one of the updates.
let dayWrites = Promise.resolve();

function chainDayWrites(task) {
  const run = dayWrites.then(task);
  dayWrites = run.catch(() => {});
  return run;
}

function updateDay(day, mutate) {
  return chainDayWrites(async () => {
    const data = await readDay(day);
    mutate(data);
    await ext.storage.local.set({ [`${DAY_PREFIX}${day}`]: data });
  });
}

/**
 * Drop every locally recorded browsing record (all day buckets and the
 * live visit). Called whenever the credential behind them changes in a
 * way that cannot be proven to be the same account: the records must
 * never be uploaded under a token that belongs to someone else.
 */
let trackingEpoch = 0;
let credentialChangeCount = 0;

function beginCredentialChange() {
  credentialChangeCount += 1;
  trackingEpoch += 1;
}

function endCredentialChange() {
  credentialChangeCount = Math.max(0, credentialChangeCount - 1);
}

function clearLocalBrowsingRecords() {
  return chainDayWrites(async () => {
    await clearAllFocusResumes();
    const all = await ext.storage.local.get(null);
    const remove = [
      CURRENT_KEY,
      ...Object.keys(all || {}).filter((key) => key.startsWith(DAY_PREFIX)),
    ];
    if (remove.length) await ext.storage.local.remove(remove);
  });
}

function clearDaySummaries() {
  return chainDayWrites(async () => {
    const all = await ext.storage.local.get(null);
    const updates = {};
    for (const [key, value] of Object.entries(all || {})) {
      if (!key.startsWith(DAY_PREFIX) || !value || !("summary" in value)) {
        continue;
      }
      const next = { ...value };
      delete next.summary;
      updates[key] = next;
    }
    if (Object.keys(updates).length) {
      await ext.storage.local.set(updates);
    }
  });
}

function validDaySummary(summary, day) {
  return Boolean(
    summary &&
      summary.day === day &&
      typeof summary.total_seconds === "number" &&
      Number.isFinite(summary.total_seconds) &&
      summary.total_seconds >= 0,
  );
}

function validIsoString(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function earlierIso(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function laterIso(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

function readDaySnapshot(day) {
  // Read the day record and the live session together inside the write chain
  // so a flush cannot land between the two reads and get counted twice.
  return chainDayWrites(async () => ({
    data: await readDay(day),
    current: await readCurrent(),
  }));
}

async function pruneDays() {
  const all = await ext.storage.local.get(null);
  const cutoff = dayKey(new Date(Date.now() - 90 * 86_400_000));
  const remove = Object.keys(all).filter(
    (key) => key.startsWith(DAY_PREFIX) && key.slice(DAY_PREFIX.length) < cutoff,
  );
  if (remove.length) await ext.storage.local.remove(remove);
}

/**
 * End time to credit to the open session.
 *
 * Normally that is "now". If the worker slept for more than five minutes
 * (browser closed, machine asleep) the extra gap was not browsing time and
 * is dropped, matching flush(). The old live-session paths capped at
 * lastSeen + 60s or + 300s, so popup/badge/dashboard disagreed with each
 * other and a sleeping worker could add five phantom minutes.
 */
function sessionEndMs(current, now = Date.now()) {
  if (!current) return now;
  const lastSeen = current.lastSeen || current.start;
  return now - lastSeen > 300_000 ? lastSeen : now;
}

function liveSessionMinutes(current, now = Date.now()) {
  if (!current) return 0;
  return Math.max(
    0,
    Math.round((sessionEndMs(current, now) - current.start) / 60_000),
  );
}

async function updateBadge() {
  // The toolbar badge always represents today, even when an old day is being
  // synced or flushed after midnight.
  const day = dayKey();
  const [settings, { data, current }] = await Promise.all([
    getSettings(),
    readDaySnapshot(day),
  ]);
  // Sum milliseconds before rounding: adding rounded per-site minutes
  // over-counted short visits (five 40-second sites became 5m, not 3m).
  let localTotalMs = Object.values(data.sites).reduce(
    (sum, site) =>
      sum + (typeof site.ms === "number" ? site.ms : site.minutes * 60_000),
    0,
  );
  if (current && dayKey(new Date(current.start)) === day) {
    localTotalMs += Math.max(0, sessionEndMs(current) - current.start);
  }
  let totalMs = localTotalMs;
  if (settings.token && validDaySummary(data.summary, day)) {
    // Combine local + live time with other devices' / pre-reinstall totals
    // without freezing between syncs or offline.
    if (
      typeof data.summary.remote_seconds === "number" &&
      Number.isFinite(data.summary.remote_seconds) &&
      data.summary.remote_seconds >= 0
    ) {
      totalMs = localTotalMs + data.summary.remote_seconds * 1000;
    } else {
      totalMs = Math.max(localTotalMs, data.summary.total_seconds * 1000);
    }
  }
  const total = Math.round(totalMs / 60_000);
  // Floor, not round: rounding showed 90m as "2h" while the popup said "1h
  // 30m", and a badge that overstates browsing time erodes trust. Truncating
  // matches the popup and only ever understates.
  const text = total >= 60 ? `${Math.floor(total / 60)}h` : total > 0 ? `${total}m` : "";
  await ext.action.setBadgeText({ text });
  await ext.action.setBadgeBackgroundColor({ color: "#30d158" });
  try {
    await ext.action.setBadgeTextColor({ color: "#04130a" });
  } catch {
    /* older Chromium builds */
  }
}

async function browserFocused() {
  try {
    const win = await ext.windows.getLastFocused();
    return Boolean(win?.focused);
  } catch {
    return true;
  }
}

async function idleState() {
  try {
    return await ext.idle.queryState(IDLE_WINDOW_SECONDS);
  } catch {
    return "active";
  }
}

async function activeTab() {
  const [tab] = await ext.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return null;
  const host = hostOf(tab.url || tab.pendingUrl || "");
  if (!host || SKIP_HOSTS.has(host) || host.endsWith(".localhost")) return null;
  return {
    host,
    label: labelFor(host),
    category: categoryFor(host),
    audible: Boolean(tab.audible),
  };
}

async function flush(endMs = Date.now()) {
  const epoch = trackingEpoch;
  const current = await readCurrent();
  if (!current) return;
  const start = current.start;
  let end = endMs;
  // The service worker can be suspended by Chrome. Only count up to the last
  // minute it was actually alive, so an overnight sleep is not one long visit.
  if (current.lastSeen && end - current.lastSeen > 300_000) {
    end = current.lastSeen;
  }
  // A session that crosses midnight must be booked to both days: the old
  // single-day write credited the after-midnight minutes to yesterday.
  //
  // It must also be split at a DST offset change. Timestamps are serialized as
  // local wall clock carrying their offset (localIso), but the backend
  // normalises with local_naive — it STRIPS the offset before comparing
  // start/end. Across a fall-back a single session's wall clock goes backwards
  // (01:50 EDT → 01:20 EST), so end ≤ start and the row is silently dropped;
  // across a spring-forward the wall-clock span is an hour longer than the real
  // duration and every range derived from it double-counts. Cutting each
  // segment so it stays inside one UTC offset makes the stripped wall clock
  // monotone while leaving the millisecond total (sum of spans) untouched.
  const offsetAt = (ms) => new Date(ms).getTimezoneOffset();
  const firstOffsetChange = (from, to) => {
    // First instant in (from, to] whose local offset differs from from's, or
    // null when the window is a single offset. Transitions are >a month apart,
    // so at most one falls inside a ≤1-day window: binary-search for it.
    if (offsetAt(from) === offsetAt(to)) return null;
    let lo = from;
    let hi = to;
    while (hi - lo > 1) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (offsetAt(mid) !== offsetAt(from)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  const segments = [];
  let cursor = start;
  while (cursor < end) {
    const cursorDate = new Date(cursor);
    const day = dayKey(cursorDate);
    const nextMidnight = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
    ).getTime();
    let segmentEnd = Math.min(end, nextMidnight);
    let nextCursor = segmentEnd;
    const change = firstOffsetChange(cursor, segmentEnd);
    if (change != null) {
      // Hand the transition instant to the next segment: its wall clock already
      // carries the new offset, so ending this one at change-1 keeps it
      // internally consistent after the backend strips the offset.
      segmentEnd = change - 1;
      nextCursor = change;
    }
    const spanMs = Math.max(0, segmentEnd - cursor);
    if (spanMs > 0) segments.push({ day, cursor, segmentEnd, spanMs });
    if (nextCursor <= cursor) break; // safety against a zero span
    cursor = nextCursor;
  }
  const touchedDays = new Set(segments.map((segment) => segment.day));

  let flushed = false;
  if (segments.length === 0) {
    await chainDayWrites(async () => {
      if (epoch !== trackingEpoch) return;
      await writeCurrent(null);
      flushed = true;
    });
  } else {
    // Book every touched day and clear the live session in ONE storage.set.
    // A separate clear could be lost if the worker was killed in between, and
    // the next tick would then count the same span a second time.
    await chainDayWrites(async () => {
      // Credential changed while this flush was pending: the visit belongs
      // to the previous account and must not be written under the new one.
      if (epoch !== trackingEpoch) return;
      const writes = {};
      const dayData = new Map();
      for (const segment of segments) {
        let data = dayData.get(segment.day);
        if (!data) {
          data = await readDay(segment.day);
          dayData.set(segment.day, data);
        }
        const site = data.sites[current.domain] || {
          domain: current.domain,
          label: current.label,
          category: current.category,
          minutes: 0,
          ms: 0,
          opens: 0,
        };
        site.label = current.label;
        site.category = current.category;
        // Accumulate in milliseconds and only floor to minutes for display.
        // Rounding each fragment on its own dropped every sub-30-second
        // visit outright and lost up to 30 seconds per site switch, so the
        // recorded total always trailed real usage.
        site.ms =
          (typeof site.ms === "number" ? site.ms : site.minutes * 60_000) +
          segment.spanMs;
        site.minutes = Math.round(site.ms / 60_000);
        data.sites[current.domain] = site;
        // Persist every positive span: dropping sub-30s visits made them
        // vanish from first/last-visit and hourly charts. The exact
        // seconds keep sub-minute visits from being reported as whole
        // minutes in the server's duration histogram and averages.
        const seconds = Math.max(1, Math.round(segment.spanMs / 1000));
        const minutes = Math.max(
          1,
          Math.round(segment.spanMs / 60_000),
        );
        data.sessions.push({
          domain: current.domain,
          label: current.label,
          start: localIso(segment.cursor),
          end: localIso(segment.segmentEnd),
          minutes,
          seconds,
        });
        if (data.sessions.length > 2000) {
          data.sessions = data.sessions.slice(-2000);
        }
        data.changedAt = Date.now();
        writes[`${DAY_PREFIX}${segment.day}`] = data;
      }
      writes[CURRENT_KEY] = null;
      await ext.storage.local.set(writes);
      flushed = true;
    });
  }
  if (!flushed) return;
  // Always paint today's badge: flushing a post-midnight segment that ended
  // before midnight must not show yesterday's total after 00:00.
  try {
    await updateBadge();
  } catch {
    /* the badge is cosmetic */
  }
  // Push every flushed day immediately. Without this, the tail of a visit
  // (the moment the tab closed or lost focus) waited for the next minute
  // alarm — and never reached the server at all when the browser was closed
  // right after.
  if (epoch !== trackingEpoch) return;
  for (const day of touchedDays) {
    void scheduleSync(day).catch(() => {});
  }
}

async function start(host, label, category, now = Date.now(), options = {}) {
  const epoch = trackingEpoch;
  await flush(now);
  if (epoch !== trackingEpoch) return;
  const day = dayKey(new Date(now));
  let wrote = false;
  await chainDayWrites(async () => {
    if (epoch !== trackingEpoch) return;
    const data = await readDay(day);
    const site = data.sites[host] || {
      domain: host,
      label,
      category,
      minutes: 0,
      ms: 0,
      opens: 0,
    };
    site.label = label;
    site.category = category;
    // A gap that merely closed and reopened the same visit (sleep, missed
    // alarm) must not inflate the site's visit count.
    if (options.countOpen !== false) site.opens += 1;
    data.sites[host] = site;
    data.changedAt = Date.now();
    await ext.storage.local.set({
      [`${DAY_PREFIX}${day}`]: data,
      [CURRENT_KEY]: {
        domain: host,
        label,
        category,
        start: now,
        lastSeen: now,
        countsOpen: options.countOpen !== false,
      },
    });
    wrote = true;
  });
  if (wrote) await updateBadge();
}

let queue = Promise.resolve();
let tickQueued = false;

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function scheduleTick() {
  // Coalesce bursts of tab/update/idle events into at most one queued tick so
  // a fast stream of events cannot build a backlog that delays attributing a
  // tab switch to the right site. A tick already running still allows one
  // fresh follow-up tick.
  if (tickQueued) return Promise.resolve();
  tickQueued = true;
  const run = enqueue(async () => {
    tickQueued = false;
    await tick();
  });
  // Every listener calls this fire-and-forget; a tick() rejection is already
  // swallowed by the queue's internal chain, but the returned promise would
  // otherwise surface as an unhandled rejection in the worker log.
  run.catch(() => {});
  return run;
}

// One sync per day at a time. Without this, a sync triggered while the
// dashboard is the active tab used to schedule another tick, which scheduled
// another sync, and so on forever — pegging a core and growing memory until
// the browser was unusable.
const activeSyncs = new Map();
const queuedSyncs = new Map();

function scheduleSync(day = dayKey()) {
  const running = activeSyncs.get(day);
  if (running) {
    // A sync is already uploading an older snapshot. Chain exactly one
    // follow-up so minutes flushed during that request are uploaded now
    // instead of waiting for the next alarm or a manual dashboard refresh.
    const followUp = queuedSyncs.get(day);
    if (followUp) return followUp;
    const next = running
      .catch(() => undefined)
      .then(() => {
        queuedSyncs.delete(day);
        return syncDay(day);
      });
    queuedSyncs.set(day, next);
    return next;
  }

  // Deliberately not routed through the tracking queue: a sync waits on
  // the network, and holding the queue would stall ticks, so a tab switch
  // during a slow sync got attributed to the previous site. Day-record
  // writes are serialised by updateDay instead.
  return syncDay(day);
}

async function tick() {
  const epoch = trackingEpoch;
  const current = await readCurrent();
  const today = dayKey();
  let resumedHost = null;

  if (current && dayKey(new Date(current.start)) !== today) {
    // The visit continues across midnight only when the screen is not locked
    // and the worker did not sleep past the 5-minute flush cap. Otherwise
    // flush() caps the visit onto yesterday's lastSeen, so morning activity on
    // the new day is a fresh visit and must count its open.
    const rolloverNow = Date.now();
    const rolloverIdle = await idleState();
    const lastSeen = current.lastSeen || current.start;
    if (rolloverIdle !== "locked" && rolloverNow - lastSeen <= 300_000) {
      resumedHost = current.domain;
    }
    await flush(rolloverIdle === "locked" ? lastSeen : rolloverNow);
    // Do not await the network here: this runs inside the tracking queue.
    if (epoch === trackingEpoch) {
      void syncDay(dayKey(new Date(current.start))).catch(() => {});
    }
  } else if (current && Date.now() - current.lastSeen > 120_000) {
    // The worker slept or an alarm was missed, not a new visit. If the
    // machine is locked, the gap was screen-locked time and must not count.
    resumedHost = current.domain;
    const gapIdle = await idleState();
    await flush(
      gapIdle === "locked"
        ? current.lastSeen || current.start
        : Date.now(),
    );
  }

  // Focus mode applies even when tracking is paused: a blocked site should
  // be replaced before it can be read.
  const [focusTab] = await ext.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  const focusUrl = focusTab?.pendingUrl || focusTab?.url || "";
  if (focusTab?.id != null && focusUrl) {
    try {
      if (await enforceFocus(focusTab.id, focusUrl)) {
        return;
      }
    } catch {
      // The tab closed between the query and the update. Skip the block,
      // not the whole tick: idle time must still be flushed.
    }
  }

  const focused = await browserFocused();
  const idle = await idleState();
  const active = await activeTab();
  // A playing video or music keeps the tab audible while the OS sees no
  // keyboard/mouse input. Stopping the timer there cut long videos down to
  // the 15-minute idle window; only pause audible tabs when the screen locks.
  if (
    !focused ||
    idle === "locked" ||
    (idle !== "active" && !active?.audible)
  ) {
    await flush();
    return;
  }
  if (!active) {
    await flush();
    return;
  }

  // The dashboard is never a tracked site. The page asks for its own sync
  // when it loads; syncing here as well created an endless sync → tick → sync
  // loop that consumed all available CPU and memory.
  const settings = await getSettings();
  if (isDashboardHost(active.host, settings)) {
    await flush();
    return;
  }

  let refreshed = false;
  await chainDayWrites(async () => {
    if (epoch !== trackingEpoch) return;
    const latest = await readCurrent();
    if (latest && latest.domain === active.host) {
      latest.lastSeen = Date.now();
      await writeCurrent(latest);
      refreshed = true;
    }
  });
  if (refreshed) {
    await updateBadge();
    return;
  }
  if (epoch !== trackingEpoch) return;

  await start(active.host, active.label, active.category, Date.now(), {
    countOpen: active.host !== resumedHost,
  });
}

function browserName() {
  if (navigator.userAgent.includes("Edg/")) return "Edge";
  if (navigator.userAgent.includes("Firefox/")) return "Firefox";
  return "Chrome";
}

/**
 * Whether the user granted the optional technicalAndInteraction data
 * collection (the browser family name sent with each sync). Firefox 140+
 * exposes a `data_collection` list in getAll(); its absence means the
 * browser has no built-in consent experience (Chrome, older Firefox), so
 * nothing is gated there.
 */
async function technicalDataGranted() {
  try {
    if (typeof ext.permissions?.getAll !== "function") return true;
    const perms = await ext.permissions.getAll();
    if (!Array.isArray(perms?.data_collection)) return true;
    return perms.data_collection.includes("technicalAndInteraction");
  } catch {
    return true;
  }
}

/**
 * Coalesce every trigger for the same day (page sync-now, the minute alarm,
 * pairing, a click) into the one sync already in flight. This keeps a burst
 * of requests from stacking up while still letting the next request run once
 * the current one finishes.
 */
function syncDay(day = dayKey()) {
  const running = activeSyncs.get(day);
  if (running) return running;

  const task = performSync(day).finally(() => {
    if (activeSyncs.get(day) === task) activeSyncs.delete(day);
  });
  activeSyncs.set(day, task);
  return task;
}

async function performSync(day = dayKey()) {
  if (credentialChangeCount > 0) {
    return { ok: false, reason: "credential-changing" };
  }
  const epoch = trackingEpoch;
  const settings = await getSettings();
  const storedOwner = await ext.storage.local.get(DATA_OWNER_KEY);
  const owner = parseDataOwner(storedOwner[DATA_OWNER_KEY]);
  if (settings.token && owner) {
    const mismatch =
      owner.account !== (settings.account || "") ||
      !owner.tokenTag ||
      owner.tokenTag !== tokenTag(settings.token) ||
      (owner.backendUrl && owner.backendUrl !== settings.backendUrl);
    if (mismatch) {
      // Local records cannot be proven to belong to the active credential
      // (account switch, pasted token, or a pre-1.0.10 unverified marker).
      // Drop them rather than uploading another account's browsing.
      await clearLocalBrowsingRecords();
      await ext.storage.local.remove(DATA_OWNER_KEY);
      void updateBadge().catch(() => {});
      return { ok: false, reason: "account-mismatch" };
    }
  }

  const { data, current } = await readDaySnapshot(day);
  const now = Date.now();
  const live =
    current && dayKey(new Date(current.start)) === day ? current : null;
  // Nothing changed and no live session to extend: an idle browser used
  // to POST the identical aggregate every minute — ~1,440 uploads a day
  // that all replaced the same rows on the server.
  if (!live && data.lastSync && (data.changedAt || 0) <= data.lastSync) {
    return { ok: true, day, skipped: true };
  }
  const snapshotChangedAt = data.changedAt || 0;
  const liveEnd = live ? sessionEndMs(live, now) : now;
  const liveMs = live ? Math.max(0, liveEnd - live.start) : 0;
  const liveMinutes = Math.round(liveMs / 60_000);

  // Send the live session as part of the aggregate without closing it. The
  // server replaces today's browser rows, so the next sync carries the same
  // total forward instead of double-counting it.
  const siteMap = new Map(
    Object.values(data.sites).map((site) => [site.domain, { ...site }]),
  );
  if (live) {
    const site = siteMap.get(live.domain) || {
      domain: live.domain,
      label: live.label,
      category: live.category,
      minutes: 0,
      ms: 0,
      opens: 0,
    };
    site.label = live.label;
    site.category = live.category;
    // Carry milliseconds and floor only once: adding a freshly rounded
    // live segment to already-rounded minutes threw away the sub-minute
    // remainder on every single sync.
    site.ms =
      (typeof site.ms === "number" ? site.ms : site.minutes * 60_000) + liveMs;
    site.minutes = Math.round(site.ms / 60_000);
    // A visit continuing across midnight already counted its open on the
    // previous day; don't force a second one into the new day's payload.
    site.opens =
      live.countsOpen === false
        ? Math.max(0, site.opens || 0)
        : Math.max(1, site.opens || 0);
    siteMap.set(live.domain, site);
  }

  // Keep the payload inside the server's limits. A single over-long domain or
  // an over-counted day used to make the whole sync fail validation (422).
  const clampDomain = (value) => String(value || "").slice(0, 180);
  const clampLabel = (value) => String(value || "").slice(0, 120);
  const clampMinutes = (value) =>
    Math.min(1440, Math.max(0, Math.round(Number(value) || 0)));
  const clampSeconds = (value) =>
    Math.min(86_400, Math.max(0, Math.round(Number(value) || 0)));

  // Sync sites with real minutes, but also sites that were only opened
  // briefly: their visit counts still prove the tracker is alive.
  const sites = [...siteMap.values()]
    .filter(
      (site) =>
        site.minutes > 0 ||
        (site.opens || 0) > 0 ||
        (typeof site.ms === "number" && site.ms > 0),
    )
    .map((site) => {
      const ms =
        typeof site.ms === "number" ? site.ms : site.minutes * 60_000;
      return {
        domain: clampDomain(site.domain),
        label: clampLabel(site.label || site.domain),
        category: String(site.category || "Browsing").slice(0, 60),
        minutes: clampMinutes(site.minutes),
        // Exact seconds let the server add sites without per-site rounding
        // drift; older servers ignore the extra field.
        seconds: clampSeconds(ms / 1000),
        opens: Math.min(
          1_000_000,
          Math.max(0, Math.round(Number(site.opens) || 0)),
        ),
      };
    })
    .sort((left, right) => right.minutes - left.minutes)
    .slice(0, 1000);

  if (!sites.length && !settings.token) {
    return { ok: false, reason: "empty" };
  }

  const sessions = [...data.sessions]
    .filter(
      (session) =>
        session &&
        clampDomain(session.domain) &&
        typeof session.start === "string" &&
        typeof session.end === "string" &&
        Number.isFinite(Date.parse(session.start)) &&
        Number.isFinite(Date.parse(session.end)),
    )
    .map((session) => ({
      domain: clampDomain(session.domain),
      label: clampLabel(session.label || session.domain),
      start: session.start,
      end: session.end,
      minutes: Math.min(1440, Math.max(1, Math.round(Number(session.minutes) || 1))),
      seconds:
        typeof session.seconds === "number" && Number.isFinite(session.seconds)
          ? Math.min(172800, Math.max(1, Math.round(session.seconds)))
          : null,
    }));
  if (live && liveMs > 0) {
    sessions.push({
      domain: clampDomain(live.domain),
      label: clampLabel(live.label || live.domain),
      start: localIso(live.start),
      end: localIso(liveEnd),
      minutes: Math.min(1440, Math.max(1, liveMinutes)),
      seconds: Math.min(172800, Math.max(1, Math.round(liveMs / 1000))),
    });
  }

  if (!settings.token) {
    return { ok: false, reason: "missing-token" };
  }
  if (credentialChangeCount > 0 || epoch !== trackingEpoch) {
    return { ok: false, reason: "credential-changed" };
  }

  const sentTotalSeconds = sites.reduce((sum, site) => sum + site.seconds, 0);
  const sentOpens = sites.reduce((sum, site) => sum + site.opens, 0);
  const sentSites = {};
  for (const site of sites) {
    sentSites[site.domain] = {
      seconds: site.seconds,
      opens: site.opens,
    };
  }

  try {
    const deviceId = await getDeviceId();
    const payload = {
      day,
      sites,
      sessions: sessions.slice(-2000),
    };
    // The browser family name is technical data: only transmit it when the
    // optional technicalAndInteraction consent is granted.
    if (await technicalDataGranted()) payload.browser = browserName();
    const response = await fetchWithTimeout(
      `${settings.backendUrl}/api/ingest/browser`,
      {
        method: "POST",
        headers: authHeaders(settings, deviceId, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify(payload),
        cache: "no-store",
        credentials: "omit",
      },
    );
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        // Only clear the token this request actually used, checked atomically
        // inside settingsChain so a slow sync can never wipe a fresh pairing.
        if (await clearTokenIfMatches(settings.token)) {
          // Drop cached cross-device account summaries, ephemeral resume URLs,
          // and any active focus block once this browser is no longer signed in.
          await clearAllFocusResumes();
          await clearDaySummaries();
          await clearFocusLock();
          void updateBadge().catch(() => {});
        }
        return { ok: false, reason: "auth-expired" };
      }
      let detail = "";
      try {
        const body = await response.json();
        if (Array.isArray(body?.detail)) {
          detail = body.detail
            .map((item) => item?.msg || item?.type || "")
            .filter(Boolean)
            .join("; ")
            .slice(0, 240);
        } else if (body?.detail) {
          detail = String(body.detail).slice(0, 240);
        }
      } catch {
        /* the body may not be JSON */
      }
      return {
        ok: false,
        reason: `backend ${response.status}`,
        detail: detail || null,
      };
    }
    // Capture the account-wide day summary the server returns together with
    // the remote-only delta (other devices / pre-reinstall history) so the
    // popup and badge keep ticking live and working offline without freezing
    // or double-counting this browser's own minutes.
    let serverSummary = null;
    try {
      const body = await response.json();
      if (validDaySummary(body?.summary, day)) {
        const rawSites = Array.isArray(body.summary.sites)
          ? body.summary.sites
          : [];
        const remoteSites = [];
        for (const site of rawSites) {
          if (!site || typeof site.domain !== "string") continue;
          const sent = sentSites[site.domain];
          const rawSeconds =
            typeof site.seconds === "number" && Number.isFinite(site.seconds)
              ? Math.max(0, site.seconds)
              : Math.max(0, Math.round(Number(site.minutes) || 0)) * 60;
          const rawOpens =
            typeof site.opens === "number" && Number.isFinite(site.opens)
              ? Math.max(0, Math.round(site.opens))
              : 0;
          const remoteSeconds = Math.max(
            0,
            rawSeconds - (sent ? sent.seconds : 0),
          );
          const remoteOpens = Math.max(0, rawOpens - (sent ? sent.opens : 0));
          if (remoteSeconds > 0 || remoteOpens > 0) {
            remoteSites.push({
              domain: site.domain,
              label: site.label || site.domain,
              category: site.category || "Browsing",
              seconds: remoteSeconds,
              opens: remoteOpens,
            });
          }
        }
        const rawOpensTotal =
          typeof body.summary.opens === "number" &&
          Number.isFinite(body.summary.opens)
            ? Math.max(0, Math.round(body.summary.opens))
            : 0;
        serverSummary = {
          ...body.summary,
          remote_seconds: Math.max(
            0,
            body.summary.total_seconds - sentTotalSeconds,
          ),
          remote_opens: Math.max(0, rawOpensTotal - sentOpens),
          remote_sites: remoteSites,
        };
      }
    } catch {
      /* older/custom servers may not return a summary */
    }
    // Stamp the sync only if nothing changed while the request was in
    // flight and the credential epoch is still the same. Writing into a new
    // account's cleared storage would create a phantom day or skip its sync.
    if (epoch === trackingEpoch) {
      await chainDayWrites(async () => {
        if (epoch !== trackingEpoch) return;
        const latest = await readDay(day);
        let updated = false;
        if (serverSummary) {
          latest.summary = serverSummary;
          updated = true;
        }
        if ((latest.changedAt || 0) <= snapshotChangedAt) {
          latest.lastSync = Date.now();
          updated = true;
        }
        if (updated) {
          await ext.storage.local.set({ [`${DAY_PREFIX}${day}`]: latest });
        }
      });
    }
    await updateBadge();
    return {
      ok: true,
      day,
      sites: sites.length,
      minutes: sites.reduce((sum, site) => sum + site.minutes, 0),
    };
  } catch (error) {
    return { ok: false, reason: String(error?.message || error) };
  }
}

async function status() {
  const settings = await getSettings();
  // Never let the popup/options poll wait on the focus endpoint: a hanging
  // fetch (captive portal, dead Wi-Fi) used to stall every number here for up
  // to 10 s. Read the cached lock locally and kick a coalesced refresh only
  // when the cached copy is stale, so an open popup does not hammer the lock
  // endpoint every 2.5 s.
  const focus = await peekFocusLock();
  if (!focus || Date.now() - (focus.fetchedAt || 0) >= STATUS_FOCUS_REFRESH_MS) {
    void refreshFocusLock().catch(() => undefined);
  }
  const day = dayKey();
  const { data, current } = await readDaySnapshot(day);
  const siteMap = new Map(
    Object.values(data.sites).map((site) => [
      site.domain,
      {
        ...site,
        ms: typeof site.ms === "number" ? site.ms : site.minutes * 60_000,
      },
    ]),
  );
  if (current && dayKey(new Date(current.start)) === day) {
    const liveMs = Math.max(0, sessionEndMs(current) - current.start);
    const row = siteMap.get(current.domain) || {
      domain: current.domain,
      label: current.label,
      category: current.category,
      minutes: 0,
      ms: 0,
      opens: 0,
    };
    row.label = current.label;
    row.category = current.category;
    row.ms += liveMs;
    row.minutes = Math.round(row.ms / 60_000);
    siteMap.set(current.domain, row);
  }
  const sites = [...siteMap.values()].sort((a, b) => b.ms - a.ms);
  const localTotalMs = sites.reduce((sum, site) => sum + site.ms, 0);
  // Sum the millisecond carry (falling back to whole minutes for records
  // stored by older builds) once, so the popup total matches the stored
  // aggregate and includes the live session in its per-site list.
  const total = Math.round(localTotalMs / 60_000);
  const totalOpens = sites.reduce((sum, site) => sum + (site.opens || 0), 0);
  const todaySessions = (data.sessions || []).filter(
    (session) => dayKey(new Date(session.start)) === day,
  );
  const ranges = [];
  for (const session of todaySessions) {
    const startMs = Date.parse(session.start);
    const endMs = Date.parse(session.end);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      ranges.push({ startMs, endMs, start: session.start, end: session.end });
    }
  }
  if (current && dayKey(new Date(current.start)) === day) {
    const startMs = current.start;
    const endMs = Math.max(startMs, sessionEndMs(current));
    ranges.push({
      startMs,
      endMs,
      start: localIso(startMs),
      end: localIso(endMs),
    });
  }
  const firstOpen = ranges.length
    ? ranges.reduce((min, item) => (item.startMs < min.startMs ? item : min)).start
    : null;
  const lastClose = ranges.length
    ? ranges.reduce((max, item) => (item.endMs > max.endMs ? item : max)).end
    : null;
  const serverSummary =
    settings.token && validDaySummary(data.summary, day) ? data.summary : null;
  const hasRemoteDelta = Boolean(
    serverSummary &&
      typeof serverSummary.remote_seconds === "number" &&
      Number.isFinite(serverSummary.remote_seconds) &&
      serverSummary.remote_seconds >= 0,
  );
  let displaySites = sites;
  let displayTotal = total;
  let displayOpens = totalOpens;
  let displayFirstOpen = firstOpen;
  let displayLastClose = lastClose;
  if (serverSummary) {
    if (hasRemoteDelta) {
      const mergedMap = new Map(
        sites.map((site) => [site.domain, { ...site }]),
      );
      if (Array.isArray(serverSummary.remote_sites)) {
        for (const remote of serverSummary.remote_sites) {
          if (!remote || typeof remote.domain !== "string") continue;
          const remoteMs =
            typeof remote.seconds === "number" && Number.isFinite(remote.seconds)
              ? Math.max(0, remote.seconds) * 1000
              : 0;
          const remoteOpens =
            typeof remote.opens === "number" && Number.isFinite(remote.opens)
              ? Math.max(0, Math.round(remote.opens))
              : 0;
          const row = mergedMap.get(remote.domain) || {
            domain: remote.domain,
            label: remote.label || remote.domain,
            category: remote.category || "Browsing",
            minutes: 0,
            ms: 0,
            opens: 0,
          };
          row.ms += remoteMs;
          row.minutes = Math.round(row.ms / 60_000);
          row.opens = (row.opens || 0) + remoteOpens;
          mergedMap.set(remote.domain, row);
        }
      }
      displaySites = [...mergedMap.values()].sort((a, b) => b.ms - a.ms);
      displayTotal = Math.round(
        (localTotalMs + serverSummary.remote_seconds * 1000) / 60_000,
      );
      const remoteOpens =
        typeof serverSummary.remote_opens === "number" &&
        Number.isFinite(serverSummary.remote_opens)
          ? Math.max(0, Math.round(serverSummary.remote_opens))
          : 0;
      displayOpens = totalOpens + remoteOpens;
    } else {
      // Legacy summary (no remote_seconds delta): keep local progress if it
      // has already moved ahead of the cached snapshot.
      const serverSites = Array.isArray(serverSummary.sites)
        ? serverSummary.sites
            .filter((site) => site && typeof site.domain === "string")
            .map((site) => ({
              domain: site.domain,
              label: site.label || site.domain,
              category: site.category || "Browsing",
              minutes: Math.max(0, Math.round(Number(site.minutes) || 0)),
              opens: Math.max(0, Math.round(Number(site.opens) || 0)),
              ms: Math.max(0, Number(site.seconds) || 0) * 1000,
            }))
        : null;
      const summaryMs = serverSummary.total_seconds * 1000;
      displaySites = localTotalMs > summaryMs ? sites : serverSites || sites;
      displayTotal = Math.round(Math.max(localTotalMs, summaryMs) / 60_000);
      const summaryOpens =
        typeof serverSummary.opens === "number" &&
        Number.isFinite(serverSummary.opens)
          ? Math.max(0, Math.round(serverSummary.opens))
          : 0;
      displayOpens = Math.max(totalOpens, summaryOpens);
    }
    displayFirstOpen = earlierIso(
      firstOpen,
      validIsoString(serverSummary.first_open),
    );
    displayLastClose = laterIso(
      lastClose,
      validIsoString(serverSummary.last_close),
    );
  }
  return {
    backendUrl: settings.backendUrl,
    tokenSet: Boolean(settings.token),
    current: current
      ? {
          domain: current.domain,
          label: current.label,
          category: current.category,
          minutes: liveSessionMinutes(current),
        }
      : null,
    totalMinutes: displayTotal,
    totalOpens: displayOpens,
    firstOpen: displayFirstOpen,
    lastClose: displayLastClose,
    lastSync: data.lastSync,
    updateReady: await getUpdateReady(),
    version: ext.runtime.getManifest().version,
    autoUpdate: settings.autoUpdate,
    sites: displaySites.slice(0, 8),
    focus: {
      active: Boolean(focus?.active),
      label: focus?.label || "Focus",
      endsAtEpochMs: focus?.endsAtEpochMs || null,
      remainingSeconds: focus?.active && focus?.endsAtEpochMs 
        ? Math.max(0, Math.floor((focus.endsAtEpochMs - Date.now()) / 1000))
        : 0,
      allowedDomains: focus?.allowedDomains || [],
    },
  };
}

let updateReady = false;
let updateApplying = false;

async function getUpdateReady() {
  const current = ext.runtime.getManifest().version;
  try {
    const stored = await ext.storage.local.get(UPDATE_READY_KEY);
    const value = stored[UPDATE_READY_KEY];
    if (!value) {
      updateReady = false;
      return false;
    }
    const installedFor =
      typeof value === "object" && value ? value.version : null;
    if (!installedFor || installedFor !== current) {
      // The flag was written by a different installed version (the update
      // has already been applied) or by the old boolean format.
      updateReady = false;
      await ext.storage.local.remove(UPDATE_READY_KEY);
      return false;
    }
    updateReady = true;
    return true;
  } catch {
    return updateReady;
  }
}

function requestUpdateCheckOnce() {
  return new Promise((resolve) => {
    if (typeof ext.runtime.requestUpdateCheck !== "function") {
      resolve({ status: "unsupported" });
      return;
    }
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => finish({ status: "timeout" }), 15_000);
    const done = (result) => {
      if (typeof result === "string") finish({ status: result });
      else if (result && typeof result.status === "string") finish(result);
      else finish({ status: "unknown" });
    };
    try {
      const maybe = ext.runtime.requestUpdateCheck(done);
      if (maybe && typeof maybe.then === "function") {
        maybe.then(done, () => finish({ status: "error" }));
      }
    } catch {
      finish({ status: "error" });
    }
  });
}

async function applyPendingUpdate() {
  if (updateApplying || typeof ext.runtime.reload !== "function") {
    return false;
  }
  updateApplying = true;
  try {
    // The open session is already in storage; push it before the worker
    // restarts. Bound the wait so an offline laptop never hangs the update.
    await Promise.race([
      scheduleSync().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    // Focus can start during that wait; never tear down blocked tabs/resume
    // URLs if it did.
    if (await hasFocusActivityForUpdate()) {
      updateApplying = false;
      return false;
    }
    // Let the caller's response (popup/options) get back before we reload.
    setTimeout(() => {
      try {
        ext.runtime.reload();
      } catch {
        updateApplying = false;
      }
    }, 150);
    return true;
  } catch {
    updateApplying = false;
    return false;
  }
}

async function hasFocusActivityForUpdate() {
  try {
    const focus = await peekFocusLock();
    if (focus?.active) return true;
  } catch {
    /* storage unavailable */
  }
  try {
    const tabs = await ext.tabs.query({});
    return (tabs || []).some(
      (tab) =>
        isFocusBlockedPageUrl(tab?.url || "") ||
        isFocusBlockedPageUrl(tab?.pendingUrl || ""),
    );
  } catch {
    return false;
  }
}

async function maybeApplyAutoUpdate() {
  const settings = await getSettings();
  if (!settings.autoUpdate) return false;
  if (!(await getUpdateReady())) return false;
  // Never tear down open blocked.html tabs or wipe session resume URLs while
  // focus mode is active or paused tabs are still waiting to release.
  if (await hasFocusActivityForUpdate()) return false;
  return applyPendingUpdate();
}

async function markUpdateReady() {
  updateReady = true;
  try {
    await ext.storage.local.set({
      [UPDATE_READY_KEY]: {
        version: ext.runtime.getManifest().version,
        ready: true,
      },
    });
  } catch {
    /* storage unavailable */
  }
  await maybeApplyAutoUpdate();
}

async function checkForExtensionUpdate() {
  const current = ext.runtime.getManifest().version;
  const result = await requestUpdateCheckOnce();
  if (result.status === "update_available") {
    await markUpdateReady();
  } else if (result.status === "no_update") {
    updateReady = false;
    try {
      await ext.storage.local.remove(UPDATE_READY_KEY);
    } catch {
      /* storage unavailable */
    }
  }
  const settings = await getSettings();
  const available =
    result.status === "update_available" || (await getUpdateReady());
  return {
    supported: result.status !== "unsupported",
    status: result.status,
    available,
    current,
    autoUpdate: settings.autoUpdate,
  };
}

async function ensureAlarms() {
  const tick = await ext.alarms.get(TICK_ALARM);
  if (!tick || tick.periodInMinutes !== 1) {
    ext.alarms.create(TICK_ALARM, { periodInMinutes: 1 });
  }
  const sync = await ext.alarms.get(SYNC_ALARM);
  if (!sync || sync.periodInMinutes !== 1) {
    ext.alarms.create(SYNC_ALARM, { periodInMinutes: 1 });
  }
  const focus = await ext.alarms.get(FOCUS_ALARM);
  if (!focus || focus.periodInMinutes !== 1) {
    ext.alarms.create(FOCUS_ALARM, { periodInMinutes: 1 });
  }
  const update = await ext.alarms.get(UPDATE_ALARM);
  if (!update || update.periodInMinutes !== 360) {
    ext.alarms.create(UPDATE_ALARM, { periodInMinutes: 360 });
  }
  // Keep the idle listener's detection window in step with idleState();
  // the default 30 seconds would report "idle" while the tick's own
  // 15-minute query still counts the session as active.
  try {
    ext.idle.setDetectionInterval(IDLE_WINDOW_SECONDS);
  } catch {
    /* older browsers without the idle API */
  }
}

const SYNC_RETRY_DAYS = 90;

/**
 * Retry recent days that still have unsynced changes.
 *
 * Every recurring trigger used to sync only "today", so a flush that failed
 * before midnight (offline, browser closed) was stranded forever while the
 * server still accepts the last couple of days.
 */
async function syncUnsyncedDays() {
  const all = await ext.storage.local.get(null);
  const cutoff = Date.now() - SYNC_RETRY_DAYS * 86_400_000;
  const tasks = [];
  for (const [key, value] of Object.entries(all || {})) {
    if (!key.startsWith(DAY_PREFIX) || !value) continue;
    const day = key.slice(DAY_PREFIX.length);
    const start = new Date(`${day}T12:00:00`).getTime();
    if (!Number.isFinite(start) || start < cutoff) continue;
    if ((value.changedAt || 0) > (value.lastSync || 0)) {
      tasks.push(scheduleSync(day).catch(() => undefined));
    }
  }
  await Promise.allSettled(tasks);
}

// Chrome does not inject a content script into tabs that were already open
// when an extension is installed or updated. Without a reload those tabs keep
// showing "extension not detected" until the person refreshes by hand, so
// reload the dashboard tabs once right after install/update. The bridge then
// loads at document_start and pairing + sync start automatically.
const DASHBOARD_HOSTS = new Set(["liveit.site", "liveit.fastapicloud.dev"]);

function isDashboardUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.pathname !== "/app" && !url.pathname.startsWith("/app/")) {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (DASHBOARD_HOSTS.has(host)) return true;
    // Unpacked development builds pair with the local dashboard.
    return (
      (host === "localhost" || host === "127.0.0.1") &&
      (url.port === "7180" || url.port === "8180")
    );
  } catch {
    return false;
  }
}

async function reloadOpenDashboardTabs() {
  try {
    const tabs = await ext.tabs.query({});
    for (const tab of tabs) {
      if (tab?.id == null) continue;
      if (!isDashboardUrl(tab.url || tab.pendingUrl || "")) continue;
      try {
        await ext.tabs.reload(tab.id);
      } catch {
        /* tab closed or the tabs API is unavailable */
      }
    }
  } catch {
    /* tabs API unavailable */
  }
}

ext.runtime.onInstalled.addListener((details) => {
  // Every fire-and-forget entry point catches: a transient storage error
  // must not surface as an unhandled rejection in the worker log.
  void ensureAlarms().catch(() => {});
  void pruneDays().catch(() => {});
  void getFocusLock(true)
    .then((focus) => {
      if (focus?.active) return enqueue(() => enforceAllOpenTabs());
    })
    .catch(() => {});
  // Push whatever is already on disk immediately, so a freshly installed
  // extension fills the dashboard without waiting for the first alarm.
  void scheduleSync().catch(() => {});
  void syncUnsyncedDays().catch(() => {});
  scheduleTick();
  if (!details || details.reason === "install" || details.reason === "update") {
    void reloadOpenDashboardTabs();
  }
  void checkForExtensionUpdate().catch(() => undefined);
});

ext.runtime.onStartup.addListener(() => {
  void ensureAlarms().catch(() => {});
  void pruneDays().catch(() => {});
  void getFocusLock(true)
    .then((focus) => {
      if (focus?.active) return enqueue(() => enforceAllOpenTabs());
    })
    .catch(() => {});
  void checkForExtensionUpdate().catch(() => undefined);
  // Browser launch: close the stored open session at its last tick BEFORE
  // any sync runs, otherwise the first upload counts the time the browser
  // was closed. Prune instead of wiping all resumes so any session-restored
  // blocked tabs that fired before onStartup keep their exact resume URLs.
  enqueue(async () => {
    await pruneFocusResumes();
    const current = await readCurrent();
    if (current) await flush(current.lastSeen || current.start);
    await tick();
  })
    .catch(() => {})
    .finally(() => {
      void scheduleSync().catch(() => {});
      void syncUnsyncedDays().catch(() => {});
    });
});

if (ext.runtime.onUpdateAvailable?.addListener) {
  ext.runtime.onUpdateAvailable.addListener(() => {
    void markUpdateReady().catch(() => undefined);
  });
}

ext.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK_ALARM) scheduleTick();
  if (alarm.name === SYNC_ALARM) {
    void updateBadge().catch(() => {});
    void scheduleSync().catch(() => {});
    void syncUnsyncedDays().catch(() => {});
    void pruneDays().catch(() => {});
    enqueue(() => pruneFocusResumes()).catch(() => {});
    void maybeApplyAutoUpdate().catch(() => undefined);
  }
  if (alarm.name === FOCUS_ALARM) {
    // Keep the network fetch off the tracking queue so a slow or offline
    // backend cannot stall tab switches or cached focus blocks for 10 s.
    void getFocusLock(true)
      .then((focus) => {
        if (focus?.active) {
          return enqueue(() => enforceAllOpenTabs()).catch(() => {});
        }
      })
      .catch(() => undefined)
      .finally(() => {
        scheduleTick();
      });
  }
  if (alarm.name === UPDATE_ALARM) {
    void checkForExtensionUpdate().catch(() => undefined);
  }
});

ext.tabs.onActivated.addListener(() => scheduleTick());
ext.tabs.onCreated.addListener((tab) => {
  const url = tab.pendingUrl || tab.url;
  if (tab.id != null && url) {
    enforceFocusQueued(tab.id, url).catch(() => {});
  }
  scheduleTick();
});
function handleTabReplaced(removedTabId, addedTabId) {
  enqueue(async () => {
    await moveFocusResume(removedTabId, addedTabId);
    try {
      const tab = await ext.tabs.get(addedTabId);
      const url = tab?.pendingUrl || tab?.url;
      if (url) await enforceFocus(addedTabId, url);
    } catch {
      /* tab closed before it could be read */
    }
  }).catch(() => {});
}

ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    enforceFocusQueued(tabId, changeInfo.url).catch(() => {});
  } else if (changeInfo.status === "complete" && (tab?.pendingUrl || tab?.url)) {
    enforceFocusQueued(tabId, tab.pendingUrl || tab.url).catch(() => {});
  }
  scheduleTick();
});
ext.tabs.onRemoved.addListener((tabId) => {
  enqueue(() => forgetFocusResume(tabId)).catch(() => {});
  scheduleTick();
});
if (ext.tabs.onReplaced?.addListener) {
  ext.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
    handleTabReplaced(removedTabId, addedTabId);
    scheduleTick();
  });
}

if (ext.webNavigation?.onBeforeNavigate) {
  ext.webNavigation.onBeforeNavigate.addListener((details) => {
    if (details.frameId !== 0 || !details.url) return;
    enforceFocusQueued(details.tabId, details.url).catch(() => {});
  });
}
// Same-document navigations (pushState/replaceState/hash) and prerendered tab
// swaps do not fire onBeforeNavigate. Without these, an SPA can move onto a
// restricted route and keep its own UI instead of the focus screen.
for (const eventName of ["onHistoryStateUpdated", "onReferenceFragmentUpdated"]) {
  if (ext.webNavigation?.[eventName]?.addListener) {
    ext.webNavigation[eventName].addListener((details) => {
      if (details.frameId !== 0 || !details.url) return;
      enforceFocusQueued(details.tabId, details.url).catch(() => {});
    });
  }
}
if (ext.webNavigation?.onTabReplaced?.addListener) {
  ext.webNavigation.onTabReplaced.addListener((details) => {
    handleTabReplaced(details.replacedTabId, details.tabId);
  });
}

if (ext.windows?.onFocusChanged?.addListener) {
  ext.windows.onFocusChanged.addListener((windowId) => {
    if (windowId === ext.windows.WINDOW_ID_NONE) {
      enqueue(() => flush()).catch(() => {});
    } else {
      scheduleTick();
    }
  });
}

if (ext.idle?.onStateChanged?.addListener) {
  ext.idle.onStateChanged.addListener(() => scheduleTick());
}

function isForeignExtensionSender(sender) {
  return Boolean(
    sender?.id && ext.runtime?.id && sender.id !== ext.runtime.id,
  );
}

function isContentScriptSender(sender) {
  // Extension pages opened in tabs (options.html, blocked.html) also have
  // sender.tab, but carry an extension URL. Anything with a web URL (or a
  // tab without an extension URL) is a content script.
  const senderUrl = sender?.url || sender?.tab?.url || "";
  if (senderUrl) return !isExtensionUrl(senderUrl);
  return Boolean(sender?.tab);
}

const DEV_LOOPBACK_PORTS = ["7180", "8180"];

function declaredDevLoopbackPorts() {
  try {
    const hosts = ext.runtime.getManifest?.()?.host_permissions || [];
    return DEV_LOOPBACK_PORTS.filter(
      (port) =>
        hosts.includes(`http://localhost:${port}/*`) ||
        hosts.includes(`http://127.0.0.1:${port}/*`),
    );
  } catch {
    return [];
  }
}

function isTrustedBridgeSender(
  sender,
  settings,
  allowAnyPath = false,
  allowDevPair = false,
) {
  if (typeof sender?.frameId === "number" && sender.frameId !== 0) {
    return false;
  }
  const senderUrl = sender?.url || sender?.tab?.url || "";
  if (!senderUrl) return false;
  let parsed;
  try {
    parsed = new URL(senderUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }
  if (
    !allowAnyPath &&
    parsed.pathname !== "/app" &&
    !parsed.pathname.startsWith("/app/")
  ) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (DASHBOARD_HOSTS.has(host)) return true;
  if (host.endsWith(".fastapicloud.dev") || host.endsWith(".liveit.site")) {
    return false;
  }
  const portOf = (url) =>
    url.port || (url.protocol === "https:" ? "443" : "80");
  // Unpacked dev builds declare localhost/127.0.0.1 dev ports in host_permissions
  // (stripped from all store zips). Allow initial pairing from those ports ONLY
  // while the extension is unpaired, never when already paired with hosted.
  if (
    allowDevPair &&
    !settings?.token &&
    parsed.protocol === "http:" &&
    isLoopbackHost(host) &&
    declaredDevLoopbackPorts().includes(portOf(parsed))
  ) {
    return true;
  }
  if (!settings?.backendUrl) return false;
  try {
    const backend = new URL(settings.backendUrl);
    if (parsed.origin === backend.origin) return true;
    return (
      isLoopbackHost(host) &&
      isLoopbackHost(backend.hostname.toLowerCase()) &&
      portOf(parsed) === portOf(backend)
    );
  } catch {
    return false;
  }
}

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (isForeignExtensionSender(_sender)) return false;
  // Every async handler answers even when its promise rejects: the
  // senders await these replies, and a silent rejection left the popup's
  // sync button and the blocked page's "Check again" hanging.
  const failWith = (reason) => ({ ok: false, reason });
  const fromContentScript = isContentScriptSender(_sender);
  if (message?.type === "liveit-sync") {
    void (async () => {
      if (fromContentScript) {
        const settings = await getSettings();
        if (!isTrustedBridgeSender(_sender, settings)) {
          return failWith("unauthorized");
        }
      }
      return scheduleSync();
    })().then(sendResponse, (error) =>
      sendResponse(failWith(String(error?.message || error))),
    );
    return true;
  }
  if (message?.type === "liveit-status") {
    if (fromContentScript) {
      sendResponse(null);
      return true;
    }
    status().then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (message?.type === "liveit-extension-status") {
    getSettings().then(
      (settings) => {
        if (
          fromContentScript &&
          !isTrustedBridgeSender(_sender, settings, false, true)
        ) {
          sendResponse(null);
          return;
        }
        sendResponse({
          tokenSet: Boolean(settings.token),
          account: settings.account || "",
          backendUrl: settings.backendUrl,
          version: ext.runtime.getManifest().version,
        });
      },
      () => sendResponse(null),
    );
    return true;
  }
  if (message?.type === "liveit-pair") {
    const payload = message.payload || {};
    const token = String(payload.token || "").trim();
    if (!token) {
      sendResponse({ ok: false, reason: "missing-token" });
      return true;
    }
    void (async () => {
      try {
        const previous = await getSettings();
        if (
          fromContentScript &&
          !isTrustedBridgeSender(_sender, previous, false, true)
        ) {
          sendResponse({ ok: false, reason: "unauthorized" });
          return;
        }
        const account = String(payload.account || "").trim();
        // Content scripts may only pair the verified origin they actually run
        // on, never an arbitrary caller-supplied backendUrl.
        const rawBackend = fromContentScript
          ? new URL(_sender.url || _sender.tab?.url || "").origin
          : payload.backendUrl || DEFAULT_BACKEND;
        const backendUrl = normalizeBackend(rawBackend);
        const stored = await ext.storage.local.get(DATA_OWNER_KEY);
        const owner = parseDataOwner(stored[DATA_OWNER_KEY]);
        const previousOwner = owner?.account || previous.account || "";
        // Clear existing records when a previous credential/owner exists and
        // differs. Fresh pre-pair browsing (no prior pairing or token) is
        // kept and attributed to this first account.
        const hadCredential = Boolean(previous.token || owner);
        const mustClear =
          hadCredential && (!account || previousOwner !== account);
        beginCredentialChange();
        try {
          if (mustClear) {
            await clearLocalBrowsingRecords();
            void updateBadge().catch(() => {});
          }
          const settings = await setSettings({
            backendUrl,
            token,
            account,
          });
          if (account) {
            await ext.storage.local.set({
              [DATA_OWNER_KEY]: {
                account,
                tokenTag: tokenTag(token),
                backendUrl: settings.backendUrl,
              },
            });
          } else {
            await ext.storage.local.remove(DATA_OWNER_KEY);
          }
          // Never inherit the previous account's cached focus lock, even
          // when the backend is unreachable right now. Clear before answering
          // so a dashboard focus-now right after pairing cannot race this reset.
          await clearFocusLock();
          sendResponse({
            ok: true,
            tokenSet: true,
            account: settings.account,
            backendUrl: settings.backendUrl,
          });
        } finally {
          endCredentialChange();
        }
        void (async () => {
          // Start the upload without making it gate focus enforcement: a slow
          // ingest request must not leave blocked sites reachable after pair.
          const syncTask = scheduleSync().catch(() => undefined);
          const focus = await getFocusLock(true);
          if (focus?.active) {
            await enqueue(() => enforceAllOpenTabs());
          }
          await syncTask;
        })().catch(() => undefined);
      } catch (error) {
        sendResponse({ ok: false, reason: String(error?.message || error) });
      }
    })();
    return true;
  }
  if (message?.type === "liveit-unpair") {
    void (async () => {
      const previous = await getSettings();
      if (
        fromContentScript &&
        !isTrustedBridgeSender(_sender, previous, true)
      ) {
        sendResponse({ ok: false, reason: "unauthorized" });
        return;
      }
      beginCredentialChange();
      try {
        const stored = await ext.storage.local.get(DATA_OWNER_KEY);
        const owner = parseDataOwner(stored[DATA_OWNER_KEY]);
        // If this browser was paired with a manual token (no account owner),
        // clear its local records on unpair so a different account signing in
        // later cannot inherit them as "fresh pre-pair browsing".
        if (previous.token && !previous.account && !owner) {
          await clearLocalBrowsingRecords();
        } else {
          // Drop cached cross-device account summaries and ephemeral resume
          // URLs so signing out never leaves private paths/sites in memory.
          await clearAllFocusResumes();
          await clearDaySummaries();
        }
        await setSettings({ token: "", account: "" });
        // Write an inactive local lock before refreshing: an offline refresh
        // keeps the previous lock, which left the user stuck in a block they
        // could not stop (the emergency stop refuses without a token).
        await clearFocusLock();
        void updateBadge().catch(() => {});
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, reason: String(error?.message || error) });
      } finally {
        endCredentialChange();
      }
    })();
    return true;
  }
  if (message?.type === "liveit-focus-now") {
    void (async () => {
      if (fromContentScript) {
        const settings = await getSettings();
        if (!isTrustedBridgeSender(_sender, settings)) {
          return failWith("unauthorized");
        }
      }
      // Drop any in-flight refresh started before the dashboard's PUT so
      // start/stop/allowlist changes always fetch post-mutation lock state.
      invalidateFocusRefresh();
      const focus = await getFocusLock(true);
      await enqueue(() => enforceAllOpenTabs());
      return { ok: true, active: Boolean(focus?.active) };
    })().then(
      sendResponse,
      (error) => sendResponse(failWith(String(error?.message || error))),
    );
    return true;
  }
  if (message?.type === "liveit-check-update") {
    if (fromContentScript) {
      sendResponse(null);
      return true;
    }
    checkForExtensionUpdate().then(sendResponse, () =>
      sendResponse({
        supported: false,
        status: "error",
        available: false,
        current: ext.runtime.getManifest().version,
        autoUpdate: true,
      }),
    );
    return true;
  }
  if (message?.type === "liveit-apply-update") {
    if (fromContentScript) {
      sendResponse(failWith("unauthorized"));
      return true;
    }
    void (async () => {
      try {
        if (await hasFocusActivityForUpdate()) {
          sendResponse({ ok: false, reason: "focus-active" });
          return;
        }
        const applied = await applyPendingUpdate();
        sendResponse(
          applied ? { ok: true } : { ok: false, reason: "unavailable" },
        );
      } catch (error) {
        sendResponse({
          ok: false,
          reason: String(error?.message || error),
        });
      }
    })();
    return true;
  }
  if (message?.type === "liveit-get-settings") {
    getSettings().then(
      (settings) =>
        sendResponse(
          // Content scripts (the bridge) only need the backend origin (plus
          // manifest-declared dev loopback ports while unpaired) to decide
          // whether a page is trusted. Never hand the device token to an
          // isolated world that posts messages to the page.
          fromContentScript
            ? {
                backendUrl: settings.backendUrl,
                devLoopbackPorts: settings.token
                  ? []
                  : declaredDevLoopbackPorts(),
              }
            : settings,
        ),
      () => sendResponse(null),
    );
    return true;
  }
  if (message?.type === "liveit-settings") {
    if (fromContentScript) {
      sendResponse(null);
      return true;
    }
    void (async () => {
      const before = await getSettings();
      const payload = { ...(message.settings || {}) };
      const nextToken =
        "token" in payload ? String(payload.token || "").trim() : before.token;
      const nextBackend =
        "backendUrl" in payload
          ? normalizeBackend(payload.backendUrl)
          : before.backendUrl;
      const credentialChanged =
        nextToken !== before.token || nextBackend !== before.backendUrl;
      if (credentialChanged && nextToken && !("account" in payload)) {
        payload.account = "";
      }
      if (credentialChanged) {
        beginCredentialChange();
      }
      let next;
      try {
        if (credentialChanged) {
          // Clear old records BEFORE committing the new credential, with
          // sync/flush aborted for this epoch, so nothing from another
          // account can ever be uploaded under the new token.
          await clearLocalBrowsingRecords();
          await ext.storage.local.remove(DATA_OWNER_KEY);
          void updateBadge().catch(() => {});
        }
        next = await setSettings(payload);
        if (
          credentialChanged &&
          next.token &&
          (next.account || "").trim()
        ) {
          await ext.storage.local.set({
            [DATA_OWNER_KEY]: {
              account: next.account,
              tokenTag: tokenTag(next.token),
              backendUrl: next.backendUrl,
            },
          });
        }
      } finally {
        if (credentialChanged) endCredentialChange();
      }
      if (credentialChanged || !next.token) {
        await clearFocusLock();
        if (next.token) {
          void getFocusLock(true).catch(() => undefined);
        }
      } else if (next.autoUpdate && (await getUpdateReady())) {
        void maybeApplyAutoUpdate().catch(() => undefined);
      }
      sendResponse(next);
    })().catch(() => {
      sendResponse(null);
    });
    return true;
  }
  if (message?.type === "liveit-focus-resume") {
    const senderUrl = _sender?.url || _sender?.tab?.url || "";
    const senderTabId = _sender?.tab?.id;
    const claimedTabId =
      Number.isInteger(message.tabId) && message.tabId >= 0
        ? message.tabId
        : null;
    if (
      fromContentScript ||
      !isFocusBlockedPageUrl(senderUrl) ||
      (senderTabId != null &&
        claimedTabId != null &&
        senderTabId !== claimedTabId)
    ) {
      sendResponse({ url: "" });
      return true;
    }
    let expectedDomain = "";
    try {
      expectedDomain = (new URL(senderUrl).searchParams.get("domain") || "")
        .trim()
        .replace(/^www\./i, "")
        .replace(/\.+$/, "")
        .toLowerCase();
    } catch {
      expectedDomain = "";
    }
    const tabId = senderTabId ?? claimedTabId;
    takeFocusResume(tabId, expectedDomain).then(
      (url) => sendResponse({ url }),
      () => sendResponse({ url: "" }),
    );
    return true;
  }
  if (message?.type === "liveit-focus") {
    if (fromContentScript) {
      sendResponse(null);
      return true;
    }
    // Blocked tabs ask for the lock on load and on a slow poll. Answer from
    // the cached lock immediately so every tab paints the same state without
    // waiting on the network; "Check again" forces a fresh fetch.
    if (message.force) {
      invalidateFocusRefresh();
      getFocusLock(true).then(sendResponse, () => sendResponse(null));
      return true;
    }
    peekFocusLock().then(
      (focus) => {
        if (focus) {
          sendResponse(focus);
          // The cached answer paints instantly; refresh in the background so
          // exemptions changed on another device still arrive without waiting
          // for the once-a-minute alarm.
          void getFocusLock(false).catch(() => undefined);
          return;
        }
        getFocusLock(true).then(sendResponse, () => sendResponse(null));
      },
      () => sendResponse(null),
    );
    return true;
  }
  if (message?.type === "liveit-stop-focus") {
    if (fromContentScript) {
      sendResponse(failWith("unauthorized"));
      return true;
    }
    void (async () => {
      const settings = await getSettings();
      // An emergency stop must work even when the backend does not: write an
      // inactive lock so the tabs release immediately.
      const writeInactiveLock = () =>
        ext.storage.local.set({
          [FOCUS_KEY]: {
            active: false,
            label: "Focus",
            endsAtEpochMs: null,
            allowedDomains: [],
            backendUrl: settings.backendUrl,
            fetchedAt: Date.now(),
          },
        });
      // Any refresh already in flight describes the pre-stop lock. Write the
      // inactive lock before any network request so blocked tabs release
      // immediately instead of waiting up to the 10s server timeout.
      invalidateFocusRefresh();
      await writeInactiveLock();
      if (!settings.token) {
        // No session to tell the server, but the local block is already lifted.
        return { ok: true };
      }
      try {
        const deviceId = await getDeviceId();
        const response = await fetchWithTimeout(
          `${settings.backendUrl}/api/focus/lock`,
          {
            method: "PUT",
            headers: authHeaders(settings, deviceId, {
              "Content-Type": "application/json",
            }),
            body: JSON.stringify({
              active: false,
              minutes: 0,
              label: "Stopped",
            }),
            cache: "no-store",
            credentials: "omit",
          },
          10_000,
        );
        if (!response.ok) {
          // A refresh may have started while the PUT was in flight.
          invalidateFocusRefresh();
          await writeInactiveLock();
          return { ok: false, reason: `backend ${response.status}` };
        }
        // Write the inactive lock directly instead of re-fetching: going back
        // through getFocusLock(true) reused a pre-stop in-flight refresh and
        // could write active=true again right after the emergency stop.
        invalidateFocusRefresh();
        await writeInactiveLock();
        return { ok: true };
      } catch (error) {
        invalidateFocusRefresh();
        await writeInactiveLock();
        return { ok: false, reason: String(error.message || error) };
      }
    })().then(
      sendResponse,
      (error) =>
        sendResponse({
          ok: false,
          reason: String(error?.message || error),
        }),
    );
    return true;
  }
  return false;
});

void ensureAlarms().catch(() => {});
