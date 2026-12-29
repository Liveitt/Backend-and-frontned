#!/usr/bin/env node
/**
 * Runs background.js against mocked WebExtension APIs and a fake clock to
 * prove the time-accounting rules the dashboard depends on:
 *
 *   1. sub-minute visits accumulate (millisecond carry) instead of being
 *      rounded away per fragment;
 *   2. a flush pushes the chunk to the server immediately, so the tail of
 *      a session is never stranded locally;
 *   3. a sync with nothing changed is skipped (no identical uploads);
 *   4. an open session's minutes appear in the payload (live math);
 *   5. an idle tick closes and records the open session.
 *
 * Run from extension/:  node tests/tracking.test.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// --- fake clock -----------------------------------------------------------
let fakeNow = Date.parse("2026-12-04T10:00:00");
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(fakeNow);
    else super(...args);
  }
  static now() {
    return fakeNow;
  }
}
globalThis.Date = FakeDate;

// --- mocked extension APIs ------------------------------------------------
const storage = new Map();
const sessionStorage = new Map();
const fetchLog = [];
const tabUpdates = [];
const reloadLog = [];
let activeUrl = "https://ideaproof.io/article";
let tabAudible = false;
let windowFocused = true;
let idleStateValue = "active";
let updateCheckStatus = "no_update";
let reloadCalls = 0;
let manifestVersion = "test";
let manifestHostPermissions = [
  "http://localhost:7180/*",
  "http://127.0.0.1:7180/*",
  "http://localhost:8180/*",
  "http://127.0.0.1:8180/*",
  "https://*.fastapicloud.dev/*",
  "https://*.liveit.site/*",
];
let messageListener = null;
let alarmListener = null;
let startupListener = null;
let tabCreatedListener = null;
let tabUpdatedListener = null;
let tabRemovedListener = null;
let tabReplacedListener = null;
let webNavBeforeListener = null;
let webNavTabReplacedListener = null;
let mockTabs = null;
let failingTabIds = new Set();
let lastBadgeText = "";

const mkListener = () => ({ addListener() {}, removeListener() {} });

globalThis.browser = {
  storage: {
    local: {
      async get(key) {
        if (key === null) {
          const out = {};
          for (const [k, v] of storage) out[k] = v;
          return out;
        }
        if (typeof key === "string") return { [key]: storage.get(key) };
        const out = {};
        for (const k of key) out[k] = storage.get(k);
        return out;
      },
      async set(obj) {
        for (const [k, v] of Object.entries(obj)) storage.set(k, v);
      },
      async remove(key) {
        for (const k of Array.isArray(key) ? key : [key]) storage.delete(k);
      },
    },
    session: {
      async get(key) {
        if (key === null) {
          const out = {};
          for (const [k, v] of sessionStorage) out[k] = v;
          return out;
        }
        if (typeof key === "string") return { [key]: sessionStorage.get(key) };
        const out = {};
        for (const k of key) out[k] = sessionStorage.get(k);
        return out;
      },
      async set(obj) {
        for (const [k, v] of Object.entries(obj)) sessionStorage.set(k, v);
      },
      async remove(key) {
        for (const k of Array.isArray(key) ? key : [key]) {
          sessionStorage.delete(k);
        }
      },
    },
  },
  runtime: {
    onInstalled: mkListener(),
    onStartup: {
      addListener(fn) {
        startupListener = fn;
      },
      removeListener() {},
    },
    onMessage: {
      addListener(fn) {
        messageListener = fn;
      },
      removeListener() {},
    },
    onUpdateAvailable: mkListener(),
    requestUpdateCheck(callback) {
      callback(updateCheckStatus);
    },
    reload() {
      reloadCalls += 1;
    },
    getURL: (p) => `chrome-extension://mock/${p}`,
    getManifest: () => ({
      version: manifestVersion,
      host_permissions: manifestHostPermissions,
    }),
    id: "mock-ext-id",
  },
  alarms: {
    onAlarm: {
      addListener(fn) {
        alarmListener = fn;
      },
      removeListener() {},
    },
    async get() {
      return null;
    },
    create() {},
  },
  tabs: {
    onActivated: mkListener(),
    onCreated: {
      addListener(fn) {
        tabCreatedListener = fn;
      },
      removeListener() {},
    },
    onUpdated: {
      addListener(fn) {
        tabUpdatedListener = fn;
      },
      removeListener() {},
    },
    onRemoved: {
      addListener(fn) {
        tabRemovedListener = fn;
      },
      removeListener() {},
    },
    onReplaced: {
      addListener(fn) {
        tabReplacedListener = fn;
      },
      removeListener() {},
    },
    async query(queryInfo) {
      if (mockTabs) {
        if (queryInfo && queryInfo.active) {
          return mockTabs.filter((t) => t.active);
        }
        return mockTabs;
      }
      return [{ id: 1, url: activeUrl, active: true, audible: tabAudible }];
    },
    async get(id) {
      if (mockTabs) {
        const found = mockTabs.find((t) => t.id === id);
        if (found) return found;
      }
      return { id, url: activeUrl, active: true, audible: tabAudible };
    },
    async update(id, props) {
      if (failingTabIds.has(id)) {
        throw new Error(`Tab ${id} was closed`);
      }
      tabUpdates.push({ id, props });
    },
    async reload(id) {
      reloadLog.push(id);
    },
  },
  windows: {
    onFocusChanged: mkListener(),
    WINDOW_ID_NONE: -1,
    async getLastFocused() {
      return { focused: windowFocused };
    },
  },
  idle: {
    onStateChanged: mkListener(),
    async queryState() {
      return idleStateValue;
    },
    setDetectionInterval() {},
  },
  webNavigation: {
    onBeforeNavigate: {
      addListener(fn) {
        webNavBeforeListener = fn;
      },
      removeListener() {},
    },
    onTabReplaced: {
      addListener(fn) {
        webNavTabReplacedListener = fn;
      },
      removeListener() {},
    },
  },
  action: {
    async setBadgeText({ text }) {
      lastBadgeText = text;
    },
    async setBadgeBackgroundColor() {},
  },
};

globalThis.fetch = async (url, options = {}) => {
  fetchLog.push({
    url: String(url),
    method: options.method || "GET",
    body: options.body ? JSON.parse(options.body) : null,
  });
  const body = { active: false, allowed: [], allowed_domains: [] };
  return {
    ok: true,
    status: 200,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  };
};

// --- load the real service worker ----------------------------------------
const code = fs.readFileSync(
  path.join(__dirname, "..", "background.js"),
  "utf8",
);
vm.runInThisContext(code, { filename: "background.js" });

for (const fn of ["start", "flush", "tick", "performSync", "readDay", "readCurrent", "dayKey", "setSettings", "enforceFocus"]) {
  assert.strictEqual(typeof globalThis[fn], "function", `${fn} must be global`);
}

// Let every fire-and-forget chain (flush → sync → stamp) drain.
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const ingests = () => fetchLog.filter((f) => f.url.includes("/api/ingest/browser"));

(async () => {
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_test_token",
    account: "test@example.com",
  });
  const day = dayKey();

  // 1. Three 25-second visits to one site must total one minute. The old
  //    per-fragment rounding recorded 0 minutes for all three.
  for (let i = 0; i < 3; i++) {
    await start("ideaproof.io", "ideaproof.io", "Browsing");
    fakeNow += 25_000;
    await flush();
    await settle();
  }
  let data = await readDay(day);
  assert.strictEqual(data.sites["ideaproof.io"].ms, 75_000, "ms carry");
  assert.strictEqual(
    data.sites["ideaproof.io"].minutes,
    1,
    "sub-minute fragments accumulate instead of vanishing",
  );

  // 2. The flush pushed the chunk to the server immediately.
  assert.ok(ingests().length >= 1, "flush triggers a sync");
  const sentSite = ingests()
    .pop()
    .body.sites.find((s) => s.domain === "ideaproof.io");
  assert.strictEqual(sentSite.minutes, 1, "payload carries the minute");
  assert.strictEqual(sentSite.seconds, 75, "payload carries exact seconds");

  // 3. Nothing changed → the next sync is skipped, not re-uploaded.
  const before = ingests().length;
  await performSync(day);
  const second = await performSync(day);
  assert.strictEqual(second.skipped, true, "unchanged sync is skipped");
  assert.strictEqual(ingests().length, before, "skipped sync sends nothing");

  // 4. An open session's elapsed minutes appear in the payload. Keep the
  //    active tab on the same site so tick() does not flush it first.
  await start("news.example", "news.example", "News");
  activeUrl = "https://news.example/";
  fakeNow += 120_000;
  await tick();
  const openSession = await readCurrent();
  assert.ok(
    openSession && openSession.domain === "news.example",
    "live session stays open when the same site remains active",
  );
  await performSync(day);
  const liveSite = ingests()
    .pop()
    .body.sites.find((s) => s.domain === "news.example");
  assert.strictEqual(liveSite.minutes, 2, "live session minutes in payload");
  assert.strictEqual(liveSite.opens, 1, "continuous visit counts one open");

  // 5. An idle tick closes and records the open session.
  idleStateValue = "idle";
  await tick();
  await settle();
  assert.strictEqual(await readCurrent(), null, "idle flush closes the session");
  data = await readDay(day);
  assert.strictEqual(data.sites["news.example"].minutes, 2, "idle span recorded");

  // 6. Focus mode: a blocked site is replaced from the cached lock without a
  //    network round-trip; allowlisted sites and the dashboard's own
  //    loopback alias are left alone, every other loopback host is enforced.
  const focusKey = "liveit:focus";
  await globalThis.browser.storage.local.set({
    [focusKey]: {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["allowed.test"],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  const fetchesBefore = fetchLog.length;
  const updatesBefore = tabUpdates.length;
  assert.strictEqual(
    await enforceFocus(5, "https://blocked.test/page?q=1"),
    true,
    "blocked site is enforced",
  );
  const blockedUpdate = tabUpdates[tabUpdates.length - 1];
  assert.ok(
    blockedUpdate.props.url.includes("blocked.html"),
    "blocked page is opened",
  );
  assert.ok(
    blockedUpdate.props.url.includes("domain=blocked.test"),
    "blocked page names the domain",
  );
  const blockedReturn = new URL(blockedUpdate.props.url).searchParams.get(
    "return",
  );
  assert.strictEqual(
    blockedReturn,
    "https://blocked.test",
    "release target carries only scheme and host",
  );
  assert.ok(
    !blockedUpdate.props.url.includes("page") &&
      !blockedUpdate.props.url.includes("q=1"),
    "blocked page URL never carries the original path or query",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:5"),
    "https://blocked.test/page?q=1",
    "the exact blocked URL is retained in session memory for resuming",
  );
  assert.ok(
    ![...storage.keys()].some((k) => k.startsWith("liveit:focusResume:")),
    "resume URLs are never written to persistent local storage",
  );
  const blockedPageSender = {
    id: "mock-ext-id",
    url: "chrome-extension://mock/blocked.html?domain=blocked.test",
    frameId: 0,
    tab: {
      id: 5,
      url: "chrome-extension://mock/blocked.html?domain=blocked.test",
    },
  };
  const resumeResult = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-focus-resume" },
      blockedPageSender,
      resolve,
    );
  });
  assert.strictEqual(
    resumeResult.url,
    "https://blocked.test/page?q=1",
    "releasing blocked tab 5 returns its exact original URL",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:5"),
    undefined,
    "consumed resume URL is removed from session memory",
  );
  const resumeAgain = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-focus-resume" },
      blockedPageSender,
      resolve,
    );
  });
  assert.strictEqual(
    resumeAgain.url,
    "",
    "resume URL is handed out only once",
  );
  assert.strictEqual(
    await enforceFocus(6, "https://allowed.test/some/page"),
    false,
    "allowlisted domain passes",
  );
  assert.strictEqual(
    await enforceFocus(7, "http://[::1]:8180/"),
    true,
    "IPv6 loopback is enforced instead of bypassing the lock",
  );
  const spoofedResume = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-focus-resume" },
      { url: "https://liveit.site/app", frameId: 0, tab: { id: 7 } },
      resolve,
    );
  });
  assert.strictEqual(
    spoofedResume.url,
    "",
    "web-page content scripts cannot read a blocked tab's resume URL",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:7"),
    "http://[::1]:8180/",
    "unauthorized resume request leaves the real tab's URL intact",
  );
  // The dashboard may be opened through any loopback alias of the paired
  // backend; a different local server on another port must not be.
  await setSettings({ backendUrl: "http://localhost:8181" });
  await globalThis.browser.storage.local.set({
    [focusKey]: {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["allowed.test"],
      backendUrl: "http://localhost:8181",
      fetchedAt: Date.now(),
    },
  });
  assert.strictEqual(
    await enforceFocus(9, "http://127.0.0.1:8181/app"),
    false,
    "dashboard on a loopback alias is exempt by port",
  );
  assert.strictEqual(
    await enforceFocus(10, "http://127.0.0.1:5173/"),
    true,
    "another local server on a different port is blocked",
  );
  await setSettings({ backendUrl: "https://backend.test" });
  assert.strictEqual(
    fetchLog.length,
    fetchesBefore,
    "enforcement never waits on the network",
  );
  assert.strictEqual(
    tabUpdates.length,
    updatesBefore + 3,
    "only the blocked tabs are replaced",
  );

  // 7. A stopped lock releases immediately.
  await globalThis.browser.storage.local.set({
    [focusKey]: {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  assert.strictEqual(
    await enforceFocus(8, "https://blocked.test/again"),
    false,
    "inactive lock stops enforcement",
  );

  // 8. A long gap while the same site stays active is a paused worker, not a
  //    second visit: close the span but keep the visit count unchanged.
  idleStateValue = "active";
  activeUrl = "https://sleep.example/";
  await start("sleep.example", "sleep.example", "Reading");
  fakeNow += 200_000;
  await tick();
  data = await readDay(day);
  assert.strictEqual(
    data.sites["sleep.example"].opens,
    1,
    "resuming the same site after a long gap keeps one visit",
  );
  assert.ok(await readCurrent(), "the resumed visit is tracked again");
  await flush();

  // 9. Installing or updating the extension reloads an already-open dashboard
  //    tab once so the content-script bridge appears without a manual refresh.
  assert.strictEqual(isDashboardUrl("https://liveit.site/app/browser"), true);
  assert.strictEqual(
    isDashboardUrl("https://liveit.fastapicloud.dev/app/setup"),
    true,
  );
  assert.strictEqual(isDashboardUrl("http://localhost:8180/app"), true);
  assert.strictEqual(isDashboardUrl("https://liveit.site/"), false);
  assert.strictEqual(isDashboardUrl("https://liveit.site/privacy"), false);
  assert.strictEqual(isDashboardUrl("https://liveit.site.evil.test/app"), false);
  assert.strictEqual(isDashboardUrl("https://example.com/app"), false);
  activeUrl = "https://liveit.site/app/browser";
  reloadLog.length = 0;
  await reloadOpenDashboardTabs();
  assert.deepStrictEqual(reloadLog, [1], "open dashboard tab is reloaded");
  activeUrl = "https://example.com/article";
  reloadLog.length = 0;
  await reloadOpenDashboardTabs();
  assert.deepStrictEqual(reloadLog, [], "other tabs are left alone");

  // 9b. The popup's site list includes the live session, not only flushed
  //     sites, so its total and rows agree while a visit is still open.
  activeUrl = "https://live.example/";
  await start("live.example", "live.example", "Browsing");
  fakeNow += 90_000;
  const liveStatus = await status();
  const liveRow = liveStatus.sites.find((site) => site.domain === "live.example");
  assert.ok(
    liveRow && liveRow.minutes === 2,
    "live session is merged into the popup site list",
  );
  await flush();

  // 10. Window/OS idle while a video or audio tab is playing must not stop
  //     the timer; a locked screen still stops it.
  idleStateValue = "idle";
  tabAudible = true;
  activeUrl = "https://video.example/";
  fakeNow += 60_000;
  await tick();
  let videoCurrent = await readCurrent();
  assert.ok(
    videoCurrent && videoCurrent.domain === "video.example",
    "audible tab keeps counting while the OS reports idle",
  );
  idleStateValue = "locked";
  await tick();
  assert.strictEqual(
    await readCurrent(),
    null,
    "a locked screen closes the session even if the tab is audible",
  );
  idleStateValue = "active";
  tabAudible = false;

  // 11. Live-session end cap is shared by popup, badge and sync: a worker
  //     that slept for over five minutes must not credit the gap.
  const now = Date.now();
  assert.strictEqual(
    sessionEndMs({ start: now - 600_000, lastSeen: now - 120_000 }, now),
    now,
    "a recent lastSeen counts up to now",
  );
  assert.strictEqual(
    sessionEndMs({ start: now - 600_000, lastSeen: now - 400_000 }, now),
    now - 400_000,
    "a >5 minute sleep stops at lastSeen",
  );
  assert.strictEqual(
    liveSessionMinutes({ start: now - 120_000, lastSeen: now }, now),
    2,
    "live minutes match the shared cap",
  );
  assert.strictEqual(
    liveSessionMinutes(
      { start: now - 600_000, lastSeen: now - 400_000 },
      now,
    ),
    3,
    "sleep gap is not counted in live minutes (200s elapsed)",
  );

  // 12. Minutes flushed while another upload is in flight get their own
  //     follow-up sync instead of waiting for the next alarm.
  let releaseFetch;
  let gated = false;
  const baseFetchGate = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (!gated && String(url).includes("/api/ingest/browser")) {
      gated = true;
      await new Promise((resolve) => {
        releaseFetch = resolve;
      });
    }
    return baseFetchGate(url, options);
  };
  activeUrl = "https://follow.example/";
  await start("follow.example", "follow.example", "Browsing");
  fakeNow += 60_000;
  const firstSync = scheduleSync(day);
  await settle();
  activeUrl = "https://second.example/";
  await tick();
  fakeNow += 60_000;
  activeUrl = "chrome://newtab";
  await tick();
  await settle();
  releaseFetch();
  await firstSync;
  await settle();
  await settle();
  const followBody = ingests().pop().body;
  assert.ok(
    followBody.sites.some((site) => site.domain === "second.example"),
    "follow-up sync carries minutes flushed during the first upload",
  );
  globalThis.fetch = baseFetchGate;

  // 13. Update handling: manual mode marks an update ready and surfaces it in
  //     status without restarting the extension behind the user's back.
  await setSettings({ autoUpdate: false });
  let update = await checkForExtensionUpdate();
  assert.strictEqual(update.status, "no_update", "no update reported");
  assert.strictEqual(update.available, false, "not available when current");
  assert.strictEqual(update.autoUpdate, false, "auto-update setting is reported");
  updateCheckStatus = "update_available";
  update = await checkForExtensionUpdate();
  assert.strictEqual(update.status, "update_available", "update reported");
  assert.strictEqual(update.available, true, "update marked ready");
  assert.strictEqual(
    reloadCalls,
    0,
    "manual mode does not restart the extension by itself",
  );
  const updateStatus = await status();
  assert.strictEqual(updateStatus.updateReady, true, "status shows update ready");
  assert.strictEqual(updateStatus.autoUpdate, false, "status carries setting");
  assert.strictEqual(updateStatus.version, "test", "status carries version");

  // 14. A ready-update flag written for an older installed version is dropped
  //     after the update applies.
  assert.strictEqual(await getUpdateReady(), true, "flag visible on same version");
  manifestVersion = "next";
  assert.strictEqual(
    await getUpdateReady(),
    false,
    "update-ready flag clears after manifest version changes",
  );
  manifestVersion = "test";

  // 15. Emergency stop lifts the local focus lock even without a token.
  await setSettings({ token: "", account: "" });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  const stopResult = await new Promise((resolve) => {
    messageListener({ type: "liveit-stop-focus" }, {}, resolve);
  });
  assert.strictEqual(stopResult.ok, true, "emergency stop works unpaired");
  const lockAfter = (await browser.storage.local.get("liveit:focus"))["liveit:focus"];
  assert.strictEqual(lockAfter.active, false, "local lock released without token");

  // 16. Pairing a different account clears local day data instead of
  //     uploading the previous account's browsing to the new one.
  await browser.storage.local.set({
    "liveit:day:2099-01-01": {
      day: "2099-01-01",
      sites: { "private-a.example": { domain: "private-a.example", minutes: 5, ms: 300000, opens: 1 } },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  await setSettings({ token: "token-a", account: "a@example.com" });
  const pairResult = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: { backendUrl: "https://backend.test", token: "token-b", account: "b@example.com" },
      },
      {},
      resolve,
    );
  });
  assert.strictEqual(pairResult.ok, true, "pair succeeds");
  const leftover = await browser.storage.local.get(null);
  assert.ok(
    !Object.keys(leftover).some((key) => key.startsWith("liveit:day:")),
    "previous account's day data cleared on account switch",
  );

  // 17. A token pasted on the options page carries no account name, so
  //     the local records cannot be proven to belong to the new
  //     credential: they must be dropped instead of uploaded under it
  //     (the account-mismatch guard alone could never fire here).
  //     Drain test 16's fire-and-forget sync first so it cannot clear
  //     this state on its own.
  await settle();
  await settle();
  await browser.storage.local.set({
    "liveit:day:2099-01-02": {
      day: "2099-01-02",
      sites: {
        "secret.example": {
          domain: "secret.example",
          minutes: 5,
          ms: 300000,
          opens: 1,
        },
      },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
    "liveit:dataOwner": "a@example.com",
  });
  await setSettings({ token: "token-a", account: "a@example.com" });
  const settingsResult = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-settings",
        settings: {
          backendUrl: "https://backend.test",
          token: "token-c",
          autoUpdate: true,
        },
      },
      {},
      resolve,
    );
  });
  assert.strictEqual(settingsResult?.token, "token-c", "swap saves the token");
  const afterSwap = await browser.storage.local.get(null);
  assert.ok(
    !Object.keys(afterSwap).some((key) => key.startsWith("liveit:day:")),
    "manual token swap drops the local day records",
  );
  assert.ok(
    !("liveit:dataOwner" in afterSwap),
    "data owner is forgotten with the records",
  );
  assert.strictEqual(
    afterSwap["liveit:settings"].account,
    "",
    "stale account name is cleared in the same write as the token",
  );
  await performSync(dayKey());
  await settle();
  assert.ok(
    !fetchLog.some((f) =>
      JSON.stringify(f.body || {}).includes("secret.example"),
    ),
    "nothing from the previous account is uploaded after the swap",
  );

  // 17b. A record left behind by an older build (owner set, account name
  //      missing while a token is active) is cleared by the sync guard
  //      instead of being uploaded or refused forever.
  await browser.storage.local.set({
    "liveit:day:2099-01-03": {
      day: "2099-01-03",
      sites: {
        "legacy.example": {
          domain: "legacy.example",
          minutes: 3,
          ms: 180000,
          opens: 1,
        },
      },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
    "liveit:dataOwner": "a@example.com",
  });
  const guarded = await performSync("2099-01-03");
  assert.strictEqual(
    guarded.reason,
    "account-mismatch",
    "sync guard fires when the owner cannot be proven",
  );
  const afterGuard = await browser.storage.local.get(null);
  assert.ok(
    !Object.keys(afterGuard).some((key) => key.startsWith("liveit:day:")),
    "guard drops the unowned records so the next sync starts clean",
  );
  assert.ok(
    !("liveit:dataOwner" in afterGuard),
    "guard forgets the stale owner",
  );

  // 18. A visit that continues across midnight is split between the two
  //     days, but the site the person never left must not be counted as
  //     a second "open" on the new day.
  fakeNow = Date.parse("2099-06-10T23:59:30");
  idleStateValue = "active";
  windowFocused = true;
  activeUrl = "https://overnight.example/";
  await start("overnight.example", "overnight.example", "Browsing");
  const beforeMidnight = await readDay("2099-06-10");
  assert.strictEqual(
    beforeMidnight.sites["overnight.example"].opens,
    1,
    "the visit counts one open on the first day",
  );
  fakeNow = Date.parse("2099-06-11T00:00:30");
  await tick();
  await settle();
  const afterMidnight = await readDay("2099-06-11");
  assert.ok(
    afterMidnight.sites["overnight.example"],
    "the continuing visit lands on the new day",
  );
  assert.strictEqual(
    afterMidnight.sites["overnight.example"].opens,
    0,
    "midnight rollover does not count a new open for the same visit",
  );
  assert.ok(
    afterMidnight.sites["overnight.example"].ms > 0,
    "the split still books time on the new day",
  );
  const firstDay = await readDay("2099-06-10");
  assert.strictEqual(
    firstDay.sites["overnight.example"].ms,
    30_000,
    "the first day keeps its 30 seconds before midnight",
  );
  assert.strictEqual(
    (await readCurrent())?.domain,
    "overnight.example",
    "the visit stays open on the new day",
  );

  // 19. normalizeBackend only accepts real web origins. Options/blocked pages
  //     concatenate it into hrefs and fetch bases, so a pasted javascript:/
  //     data: value must fall back to the default rather than become a link
  //     target, and a bare "liveit.site" (which would make fetch hit
  //     "liveit.site/api/…") must be corrected too.
  assert.strictEqual(normalizeBackend("javascript:alert(1)"), "https://liveit.site");
  assert.strictEqual(normalizeBackend("data:text/html,x"), "https://liveit.site");
  assert.strictEqual(normalizeBackend("https://liveit.site/"), "https://liveit.site");
  assert.strictEqual(normalizeBackend("http://localhost:8180"), "http://localhost:8180");
  assert.strictEqual(normalizeBackend(""), "https://liveit.site");

  // 20. domainMatches must not fail open on a malformed allow entry, and
  //     isDashboardHost must be an exact host (not a suffix) so a foreign
  //     tenant subdomain is neither focus-exempt nor untracked.
  assert.strictEqual(domainMatches("github.com", "github.com"), true);
  assert.strictEqual(domainMatches("gist.github.com", "github.com"), true);
  assert.strictEqual(domainMatches("github.com", "github.com/other-user"), false);
  assert.strictEqual(domainMatches("evil.example", "github.com/x"), false);
  assert.strictEqual(
    isDashboardHost("liveit.site", { backendUrl: "https://liveit.site" }),
    true,
  );
  assert.strictEqual(
    isDashboardHost("someone-else.liveit.site", {
      backendUrl: "https://liveit.site",
    }),
    false,
    "a foreign tenant is not the dashboard host",
  );

  // 21. A session spanning a UTC-offset change (DST) is split, so the backend —
  //     which strips the offset via local_naive before comparing start/end —
  //     never sees a reversed (fall-back drop) or stretched (spring-forward
  //     double count) wall-clock span. The millisecond total is preserved.
  const DST_T = Date.parse("2026-11-01T12:00:00");
  const realOffset = Date.prototype.getTimezoneOffset;
  Date.prototype.getTimezoneOffset = function () {
    return this.getTime() < DST_T ? 240 : 300; // -4 -> -5 style fall-back
  };
  const dstStart = Date.parse("2026-11-01T11:40:00");
  const dstEnd = Date.parse("2026-11-01T12:20:00");
  await writeCurrent({
    domain: "dst.example",
    label: "dst.example",
    category: "Browsing",
    start: dstStart,
    lastSeen: dstEnd,
  });
  await flush(dstEnd);
  Date.prototype.getTimezoneOffset = realOffset;
  const dstData = await readDay(dayKey(new Date(dstStart)));
  const dstSessions = dstData.sessions.filter((s) => s.domain === "dst.example");
  assert.ok(
    dstSessions.length >= 2,
    "the offset change splits the session into monotone pieces",
  );
  for (const s of dstSessions) {
    assert.ok(
      s.end.slice(0, 19) > s.start.slice(0, 19),
      `stripped end after start: ${s.start} -> ${s.end}`,
    );
  }
  assert.strictEqual(
    dstData.sites["dst.example"].minutes,
    40,
    "splitting preserves the millisecond total (40m)",
  );
  await flush();

  // 22. status() answers from local storage even when the focus endpoint hangs
  //     (popup polls every 2.5 s; it must not freeze on a dead/captive network).
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_status",
    account: "status@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: 1, // stale → a fetch would normally be triggered
    },
  });
  const savedFetch = globalThis.fetch;
  let releaseHang;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      await new Promise((resolve) => {
        releaseHang = resolve;
      });
    }
    return savedFetch(url, opts);
  };
  let statusResolved = false;
  const statusP = status().then((v) => {
    statusResolved = true;
    return v;
  });
  // Yield long enough that the fire-and-forget refresh reaches the hanging
  // fetch; status() must still resolve without it.
  await settle();
  await settle();
  assert.ok(statusResolved, "status resolves without the focus fetch finishing");
  const statusValue = await statusP;
  assert.ok(
    statusValue && typeof statusValue.totalMinutes === "number",
    "status returns locally computed numbers",
  );
  if (releaseHang) releaseHang();
  globalThis.fetch = savedFetch;

  // 19. Sub-minute visits keep their exact seconds through the payload:
  //     the one-minute floor must not inflate the server's duration
  //     histogram and per-site averages.
  await flush();
  await settle();
  const shortDay = dayKey();
  await start("quick.example", "quick.example", "Browsing");
  fakeNow += 5_000;
  await flush();
  await settle();
  const quickData = await readDay(shortDay);
  const quickSession = quickData.sessions[quickData.sessions.length - 1];
  assert.strictEqual(
    quickSession.seconds,
    5,
    "stored session keeps the exact seconds",
  );
  assert.strictEqual(
    quickSession.minutes,
    1,
    "minutes keep the one-minute floor for older servers",
  );
  await performSync(shortDay);
  const sentSession = ingests()
    .pop()
    .body.sessions.find((item) => item.domain === "quick.example");
  assert.strictEqual(sentSession.seconds, 5, "payload carries exact seconds");

  // 20. A heavy day keeps its full session list: the old 800-row cap
  //     silently dropped the earliest sessions while the per-site totals
  //     kept the time, so first-open and hourly opens disagreed with the
  //     totals. The server accepts up to 2000 per day.
  const capDay = "2099-06-12";
  const seeded = [];
  for (let index = 0; index < 850; index += 1) {
    const startMs =
      Date.parse("2099-06-12T00:00:00") + index * 60_000;
    seeded.push({
      domain: "heavy.example",
      label: "heavy",
      start: localIso(startMs),
      end: localIso(startMs + 60_000),
      minutes: 1,
    });
  }
  await browser.storage.local.set({
    [`liveit:day:${capDay}`]: {
      day: capDay,
      sites: {},
      sessions: seeded,
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  fakeNow = Date.parse("2099-06-12T14:00:00");
  idleStateValue = "active";
  windowFocused = true;
  activeUrl = "https://heavy.example/";
  await start("heavy.example", "heavy.example", "Browsing");
  fakeNow += 10_000;
  await flush();
  await settle();
  const heavyData = await readDay(capDay);
  assert.ok(
    heavyData.sessions.length > 800,
    "the day record no longer truncates at 800 sessions",
  );
  await performSync(capDay);
  assert.strictEqual(
    ingests().pop().body.sessions.length,
    heavyData.sessions.length,
    "the payload keeps every session of a heavy day",
  );

  // 23. Loopback port isolation: when paired with http://localhost:8181,
  //     http://localhost:5173/ (same hostname, different port) must still be
  //     blocked during focus mode, while http://localhost:8181/app is allowed.
  await setSettings({
    backendUrl: "http://localhost:8181",
    token: "lv1_local",
    account: "local@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["github.com"],
      backendUrl: "http://localhost:8181",
      fetchedAt: Date.now(),
    },
  });
  assert.strictEqual(
    await enforceFocus(20, "http://localhost:8181/app/focus"),
    false,
    "dashboard on its own loopback port is allowed",
  );
  assert.strictEqual(
    await enforceFocus(21, "http://localhost:5173/"),
    true,
    "another server on localhost with a different port is blocked",
  );

  // 24. Trailing DNS root dots are stripped by hostOf so allowlists, skip
  //     lists, and domain labels treat "github.com." and "github.com" alike.
  assert.strictEqual(hostOf("https://github.com./repo"), "github.com");
  assert.strictEqual(hostOf("http://localhost.:8180/"), "localhost");
  assert.strictEqual(
    await enforceFocus(22, "https://github.com./repo"),
    false,
    "allowlisted site with trailing root dot stays allowed",
  );
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_focus_now",
    account: "focus@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });

  // 25. liveit-focus-now invalidates any stale pre-PUT in-flight focus fetch
  //     and keeps blocking remaining tabs even if one open tab throws (closed).
  const savedFetchFocusNow = globalThis.fetch;
  let releasePrePut = null;
  let focusCalls = 0;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      focusCalls += 1;
      const callNum = focusCalls;
      if (callNum === 1) {
        // Stale pre-PUT poll still in flight returning active: false
        await new Promise((resolve) => {
          releasePrePut = resolve;
        });
        const body = { active: false, allowed_domains: [] };
        return {
          ok: true,
          status: 200,
          json: async () => body,
          text: async () => JSON.stringify(body),
        };
      }
      // Fresh post-PUT fetch returning active: true
      const body = {
        active: true,
        label: "Sprint",
        ends_at_epoch_ms: Date.now() + 600_000,
        allowed_domains: [],
      };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }
    return savedFetchFocusNow(url, opts);
  };
  const prePutPromise = refreshFocusLock();
  await settle();
  mockTabs = [
    { id: 101, url: "https://closing.example/", active: false },
    { id: 102, url: "https://distraction.example/", active: true },
  ];
  failingTabIds = new Set([101]);
  const updatesBeforeFocusNow = tabUpdates.length;
  const focusNowResult = await new Promise((resolve) => {
    messageListener({ type: "liveit-focus-now" }, {}, resolve);
  });
  assert.strictEqual(focusNowResult.ok, true, "liveit-focus-now succeeds");
  assert.strictEqual(
    focusNowResult.active,
    true,
    "liveit-focus-now fetches post-PUT active state instead of stale in-flight poll",
  );
  assert.ok(
    tabUpdates
      .slice(updatesBeforeFocusNow)
      .some((u) => u.id === 102 && u.props.url.includes("distraction.example")),
    "remaining tabs are still blocked when an earlier tab throws on update",
  );
  // Now resolve the stale pre-PUT poll — it must NOT overwrite the active lock.
  releasePrePut();
  await prePutPromise;
  const lockAfterStale = (await browser.storage.local.get("liveit:focus"))[
    "liveit:focus"
  ];
  assert.strictEqual(
    lockAfterStale.active,
    true,
    "stale pre-PUT focus response does not overwrite active lock",
  );
  mockTabs = null;
  failingTabIds = new Set();
  globalThis.fetch = savedFetchFocusNow;

  // 26. FOCUS_ALARM runs its network fetch off the tracking queue so a hanging
  //     focus endpoint does not stall tab tracking or cached focus enforcement.
  let releaseAlarmHang = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      await new Promise((resolve) => {
        releaseAlarmHang = resolve;
      });
    }
    return savedFetchFocusNow(url, opts);
  };
  assert.ok(alarmListener, "background registers alarms.onAlarm listener");
  alarmListener({ name: "liveit:focus" });
  await settle();
  let queuedResolved = false;
  const queuedP = enforceFocusQueued(30, "https://blocked-during-hang.test/").then(
    (blocked) => {
      queuedResolved = true;
      return blocked;
    },
  );
  await settle();
  assert.strictEqual(
    queuedResolved,
    true,
    "queued focus enforcement does not stall behind a hanging FOCUS_ALARM fetch",
  );
  assert.strictEqual(
    await queuedP,
    true,
    "cached focus lock still blocks tabs while FOCUS_ALARM fetch hangs",
  );
  if (releaseAlarmHang) releaseAlarmHang();
  globalThis.fetch = savedFetchFocusNow;
  await settle();

  // Clear focus lock for subsequent tracking tests.
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });

  // 26b. Blocked pages receive the cached lock immediately even while a
  //      background refresh is hanging; that refresh still updates storage.
  const savedFetchFocusMessage = globalThis.fetch;
  let releaseFocusMessage = null;
  let focusMessageCalls = 0;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      focusMessageCalls += 1;
      await new Promise((resolve) => {
        releaseFocusMessage = resolve;
      });
      const body = {
        active: true,
        label: "Sprint",
        ends_at_epoch_ms: Date.now() + 600_000,
        allowed_domains: ["github.com"],
      };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }
    return savedFetchFocusMessage(url, opts);
  };
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Pomodoro",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["docs.google.com"],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now() - 60_000,
    },
  });
  const cachedFocusReply = await new Promise((resolve) => {
    messageListener({ type: "liveit-focus" }, {}, resolve);
  });
  assert.strictEqual(
    cachedFocusReply.label,
    "Pomodoro",
    "blocked page gets the cached lock without waiting on the network",
  );
  assert.deepStrictEqual(
    cachedFocusReply.allowedDomains,
    ["docs.google.com"],
    "cached exemptions are returned immediately",
  );
  await settle();
  assert.strictEqual(
    typeof releaseFocusMessage,
    "function",
    "a stale cached lock starts a background refresh",
  );
  assert.strictEqual(focusMessageCalls, 1);
  releaseFocusMessage();
  await settle();
  await settle();
  const refreshedFocus = (await browser.storage.local.get("liveit:focus"))[
    "liveit:focus"
  ];
  assert.strictEqual(
    refreshedFocus.label,
    "Sprint",
    "background refresh updates the cached lock for open blocked tabs",
  );
  assert.deepStrictEqual(refreshedFocus.allowedDomains, ["github.com"]);
  globalThis.fetch = savedFetchFocusMessage;
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });

  // 27. Midnight rollover while screen is locked closes the visit at lastSeen
  //     instead of crediting locked screen time into the new day.
  fakeNow = Date.parse("2099-07-01T23:56:00");
  idleStateValue = "active";
  windowFocused = true;
  activeUrl = "https://locked-midnight.example/";
  await start("locked-midnight.example", "locked-midnight.example", "Browsing");
  fakeNow = Date.parse("2099-07-02T00:00:30"); // 4.5m gap (<5m cap) while locked
  idleStateValue = "locked";
  await tick();
  await settle();
  const lockedNewDay = await readDay("2099-07-02");
  assert.strictEqual(
    lockedNewDay.sites["locked-midnight.example"],
    undefined,
    "locked screen time across midnight must not spill into the new day",
  );
  idleStateValue = "active";

  // 28. Stale 401 from an old token does NOT clear a fresh token paired while
  //     the old sync was in flight, and a stale-epoch 200 does NOT write a
  //     phantom day record into the new account's cleared storage.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_old_token",
    account: "old@example.com",
  });
  await browser.storage.local.set({
    "liveit:dataOwner": {
      account: "old@example.com",
      tokenTag: "ld_token",
      backendUrl: "https://backend.test",
    },
    "liveit:day:2099-08-01": {
      day: "2099-08-01",
      sites: {
        "old-account.example": {
          domain: "old-account.example",
          label: "old-account.example",
          category: "Browsing",
          minutes: 1,
          ms: 60_000,
          opens: 1,
        },
      },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  const savedFetch401 = globalThis.fetch;
  let release401 = null;
  let gated401 = false;
  globalThis.fetch = async (url, opts) => {
    if (!gated401 && String(url).includes("/api/ingest/browser")) {
      gated401 = true;
      await new Promise((resolve) => {
        release401 = resolve;
      });
      return {
        ok: false,
        status: 401,
        json: async () => ({ detail: "revoked" }),
        text: async () => JSON.stringify({ detail: "revoked" }),
      };
    }
    return savedFetch401(url, opts);
  };
  const oldSyncP = performSync("2099-08-01");
  await settle();
  assert.strictEqual(
    typeof release401,
    "function",
    "old sync reached fetch before pairing new account",
  );
  // Pair a new account while the old sync is still awaiting its 401 response.
  await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: {
          backendUrl: "https://backend.test",
          token: "lv1_fresh_token",
          account: "new@example.com",
        },
      },
      {},
      resolve,
    );
  });
  release401();
  await oldSyncP;
  await settle();
  const settingsAfter401 = await getSettings();
  assert.strictEqual(
    settingsAfter401.token,
    "lv1_fresh_token",
    "stale 401 never wipes a freshly paired token",
  );

  // Also test stale-epoch 200: must NOT stamp lastSync into cleared storage.
  await browser.storage.local.set({
    "liveit:day:2099-08-03": {
      day: "2099-08-03",
      sites: {
        "stale-200.example": {
          domain: "stale-200.example",
          label: "stale-200.example",
          category: "Browsing",
          minutes: 1,
          ms: 60_000,
          opens: 1,
        },
      },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  let release200 = null;
  let gated200 = false;
  globalThis.fetch = async (url, opts) => {
    if (!gated200 && String(url).includes("/api/ingest/browser")) {
      gated200 = true;
      await new Promise((resolve) => {
        release200 = resolve;
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
        text: async () => JSON.stringify({ ok: true }),
      };
    }
    return savedFetch401(url, opts);
  };
  const stale200P = performSync("2099-08-03");
  await settle();
  assert.strictEqual(typeof release200, "function");
  await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: {
          backendUrl: "https://backend.test",
          token: "lv1_third_token",
          account: "third@example.com",
        },
      },
      {},
      resolve,
    );
  });
  release200();
  await stale200P;
  await settle();
  const afterStale200 = await browser.storage.local.get(null);
  assert.strictEqual(
    "liveit:day:2099-08-03" in afterStale200,
    false,
    "stale-epoch 200 sync must not recreate a cleared day record",
  );
  globalThis.fetch = savedFetch401;

  // 29. Unpairing a manual-token session (no account owner) clears local day
  //     records so a different account pairing later cannot inherit them.
  await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-settings",
        settings: { token: "lv1_manual_only" },
      },
      {},
      resolve,
    );
  });
  await browser.storage.local.set({
    "liveit:day:2099-08-02": {
      day: "2099-08-02",
      sites: {
        "manual-private.example": {
          domain: "manual-private.example",
          minutes: 4,
          ms: 240_000,
          opens: 1,
        },
      },
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  await new Promise((resolve) => {
    messageListener({ type: "liveit-unpair" }, {}, resolve);
  });
  const afterManualUnpair = await browser.storage.local.get(null);
  assert.ok(
    !Object.keys(afterManualUnpair).some((key) => key.startsWith("liveit:day:")),
    "unpairing an unattributed manual token drops local day records",
  );

  // 30. isDashboardUrl requires /app or /app/*, not /apple.
  assert.strictEqual(isDashboardUrl("https://liveit.site/app"), true);
  assert.strictEqual(isDashboardUrl("https://liveit.site/apple"), false);

  // 31. A skewed device/server clock must not shorten or drop a focus lock:
  //     the local deadline comes from the server's relative remaining time,
  //     not by comparing Date.now() with the server's absolute ends_at.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_skew_token",
    account: "skew@example.com",
  });
  const savedFetchSkew = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      const body = {
        active: true,
        label: "Pomodoro",
        // Server clock appears 10 minutes behind the device clock, while
        // the block actually still has 600 seconds left.
        ends_at_epoch_ms: fakeNow - 10_000,
        remaining_seconds: 600,
        allowed_domains: [],
      };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }
    return savedFetchSkew(url, opts);
  };
  assert.strictEqual(typeof refreshFocusLock, "function");
  const refreshed = await refreshFocusLock();
  assert.strictEqual(
    refreshed.active,
    true,
    "lock stays active despite the server deadline appearing in the past",
  );
  assert.ok(
    Math.abs(refreshed.endsAtEpochMs - (fakeNow + 600_000)) <= 1000,
    "local deadline uses remaining_seconds rather than the skewed absolute clock",
  );
  const skewedStatus = await status();
  assert.strictEqual(skewedStatus.focus.active, true, "popup sees active lock");
  assert.ok(
    skewedStatus.focus.remainingSeconds >= 599 &&
      skewedStatus.focus.remainingSeconds <= 600,
    "popup countdown reflects the real remaining time",
  );
  globalThis.fetch = savedFetchSkew;

  // 32. A reinstall starts with an empty local store, but the server still
  //     has today's earlier data under the previous device. The sync response
  //     carries the account-wide summary so the popup and options match the
  //     dashboard instead of showing only post-reinstall minutes.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_reinstall",
    account: "reinstall@example.com",
  });
  const reinstallDay = "2099-08-04";
  await browser.storage.local.set({
    [`liveit:day:${reinstallDay}`]: {
      day: reinstallDay,
      sites: {},
      sessions: [],
      lastSync: 0,
      changedAt: Date.now(),
    },
  });
  const savedFetchSummary = globalThis.fetch;
  let emptySyncPayload = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/ingest/browser")) {
      emptySyncPayload = JSON.parse(opts.body);
      const body = {
        ok: true,
        day: reinstallDay,
        browser: "Firefox",
        sites: 1,
        sessions: 0,
        summary: {
          day: reinstallDay,
          total_seconds: 13_520,
          total_minutes: 225,
          opens: 8,
          sites: [
            {
              domain: "docs.example",
              label: "Docs",
              category: "Browsing",
              seconds: 13_500,
              minutes: 225,
              opens: 7,
            },
            {
              domain: "addons.mozilla.org",
              label: "addons.mozilla.org",
              category: "Browsing",
              seconds: 20,
              minutes: 0,
              opens: 1,
            },
          ],
          first_open: `${reinstallDay}T09:00:00`,
          last_close: `${reinstallDay}T10:00:20`,
        },
      };
      return {
        ok: true,
        status: 200,
        async json() {
          return body;
        },
        async text() {
          return JSON.stringify(body);
        },
      };
    }
    return savedFetchSummary(url, opts);
  };
  const syncedReinstall = await performSync(reinstallDay);
  assert.strictEqual(syncedReinstall.ok, true, "reinstall sync succeeds");
  assert.ok(emptySyncPayload, "empty paired sync still asks the server");
  assert.strictEqual(emptySyncPayload.sites.length, 0, "payload has no local sites");
  const storedReinstall = await readDay(reinstallDay);
  assert.strictEqual(
    storedReinstall.summary.total_seconds,
    13_520,
    "sync stores the server day summary",
  );
  // Point status() at today's bucket and copy the synced record there so the
  // popup path (which always reads today's storage key) is exercised.
  const realDay = dayKey();
  const realRecord = await readDay(realDay);
  realRecord.summary = { ...storedReinstall.summary, day: realDay };
  await browser.storage.local.set({
    [`liveit:day:${realDay}`]: realRecord,
  });
  const reinstallStatus = await status();
  assert.strictEqual(
    reinstallStatus.totalMinutes,
    225,
    "popup total includes time recorded before reinstall",
  );
  assert.strictEqual(reinstallStatus.totalOpens, 8, "visit count matches server");
  assert.strictEqual(
    reinstallStatus.sites[0].domain,
    "docs.example",
    "top sites include earlier devices",
  );
  assert.strictEqual(
    reinstallStatus.firstOpen,
    storedReinstall.summary.first_open,
    "active range uses the combined server summary",
  );
  globalThis.fetch = savedFetchSummary;

  // 33. Live and offline browsing after a summary sync must keep advancing
  //     the popup, badge, and site list on top of pre-reinstall/other-device
  //     totals without freezing or double-counting after the next sync.
  activeUrl = "https://github.com/liveit";
  await start("github.com", "GitHub", "Work");
  fakeNow += 180_000; // +3m live session on a new site (not yet synced)
  const liveMergedStatus = await status();
  assert.strictEqual(
    liveMergedStatus.totalMinutes,
    228,
    "live browsing adds on top of cached account-wide summary instead of freezing",
  );
  assert.strictEqual(
    liveMergedStatus.totalOpens,
    9,
    "local opens add to remote opens",
  );
  assert.ok(
    liveMergedStatus.sites.some((s) => s.domain === "github.com" && s.minutes === 3),
    "newly opened local site appears immediately alongside remote sites",
  );
  assert.ok(
    liveMergedStatus.sites.some((s) => s.domain === "docs.example" && s.minutes === 225),
    "remote pre-reinstall site stays visible alongside live local site",
  );
  await updateBadge();
  assert.strictEqual(
    lastBadgeText,
    "3h",
    "badge reflects combined live + remote total",
  );
  // Follow-up sync returns combined server total (remote 13520s + local 180s = 13700s):
  // must NOT double-count local 180s on top of combined 13700s.
  const savedFetchMerge = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/ingest/browser")) {
      const sent = JSON.parse(opts.body);
      const sentSec = sent.sites.reduce((sum, s) => sum + s.seconds, 0);
      const sentOpens = sent.sites.reduce((sum, s) => sum + s.opens, 0);
      const body = {
        ok: true,
        day: realDay,
        browser: "Chrome",
        sites: sent.sites.length,
        sessions: sent.sessions.length,
        summary: {
          day: realDay,
          total_seconds: 13_520 + sentSec,
          total_minutes: Math.round((13_520 + sentSec) / 60),
          opens: 8 + sentOpens,
          sites: [
            {
              domain: "docs.example",
              label: "Docs",
              category: "Browsing",
              seconds: 13_500,
              minutes: 225,
              opens: 7,
            },
            {
              domain: "github.com",
              label: "GitHub",
              category: "Work",
              seconds: sentSec,
              minutes: Math.round(sentSec / 60),
              opens: sentOpens,
            },
          ],
          first_open: `${realDay}T09:00:00`,
          last_close: `${realDay}T10:00:20`,
        },
      };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }
    return savedFetchMerge(url, opts);
  };
  await flush();
  await settle();
  const postSyncStatus = await status();
  assert.strictEqual(
    postSyncStatus.totalMinutes,
    228,
    "post-sync popup total stays exact with zero double-counting",
  );
  assert.strictEqual(postSyncStatus.totalOpens, 9, "post-sync opens stay exact");
  globalThis.fetch = savedFetchMerge;

  // 34. Signing out (liveit-unpair) clears cached cross-device summaries so
  //     another browser's sites/totals are never shown while signed out.
  await new Promise((resolve) => {
    messageListener({ type: "liveit-unpair" }, {}, resolve);
  });
  const unpairedStatus = await status();
  assert.strictEqual(
    unpairedStatus.totalMinutes,
    3,
    "signed-out popup shows only this browser's local total, never remote devices",
  );
  assert.ok(
    !unpairedStatus.sites.some((s) => s.domain === "docs.example"),
    "signed-out popup drops remote cross-device sites",
  );
  await updateBadge();
  assert.strictEqual(
    lastBadgeText,
    "3m",
    "signed-out badge reflects only local browsing",
  );

  // 35. Malformed summary payloads (total_seconds: null / "" / negative) are
  //     ignored rather than coercing null to 0 and zeroing local totals.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_malformed",
    account: "malformed@example.com",
  });
  const corruptRecord = await readDay(realDay);
  corruptRecord.summary = {
    day: realDay,
    total_seconds: null,
    opens: null,
    sites: [],
    first_open: "not-a-date",
    last_close: "not-a-date",
  };
  await browser.storage.local.set({ [`liveit:day:${realDay}`]: corruptRecord });
  const safeStatus = await status();
  assert.strictEqual(
    safeStatus.totalMinutes,
    3,
    "null total_seconds in summary is rejected instead of coercing to 0",
  );

  // 36. MV3 runtime.onMessage sender isolation: foreign extension IDs,
  //     content scripts invoking privileged actions, untrusted subdomains,
  //     and spoofed backendUrl on liveit-pair are all rejected/clamped.
  const foreignResult = messageListener(
    { type: "liveit-status" },
    { id: "attacker-extension-id" },
    () => {
      throw new Error("foreign extension should not receive a response");
    },
  );
  assert.strictEqual(foreignResult, false, "foreign extension sender rejected");

  const csSettings = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-settings", settings: { backendUrl: "https://evil.test" } },
      { id: "mock-ext-id", tab: { id: 9 }, url: "https://liveit.site/app", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(csSettings, null, "content script cannot write liveit-settings");

  const csStatus = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-status" },
      { id: "mock-ext-id", tab: { id: 9 }, url: "https://liveit.site/app", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(csStatus, null, "content script cannot read liveit-status");

  const evilPair = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: { backendUrl: "https://liveit.site", token: "x", account: "a@b.c" },
      },
      { id: "mock-ext-id", tab: { id: 9 }, url: "https://evil.liveit.site/app", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(
    evilPair.ok,
    false,
    "untrusted subdomain content script cannot pair extension",
  );

  const clampedPair = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: {
          backendUrl: "https://attacker.evil",
          token: "lv1_legit_pair",
          account: "legit@example.com",
        },
      },
      { id: "mock-ext-id", tab: { id: 9 }, url: "https://liveit.site/app/browser", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(clampedPair.ok, true, "trusted content script pair succeeds");
  assert.strictEqual(
    clampedPair.backendUrl,
    "https://liveit.site",
    "content-script liveit-pair binds to verified sender origin, ignoring spoofed backendUrl",
  );
  // Pair response is sent before its background sync/focus enforcement runs.
  await settle();

  // 37. focusResume security & lifecycle:
  //     (a) URLs with embedded credentials or >8KB are never retained in
  //         session memory;
  //     (b) tabs.onUpdated firing on a blocked URL does not race and drop the
  //         saved resume URL, whereas navigating to an allowed site forgets it;
  //     (c) duplicate tabs.onReplaced + webNavigation.onTabReplaced preserve
  //         the resume URL cleanly on the replacement tab;
  //     (d) liveit-focus-resume refuses a mismatched ?domain= parameter;
  //     (e) normal focus stop preserves resume URLs for open blocked tabs,
  //         while liveit-unpair and account switches wipe all resume URLs;
  //     (f) pruneFocusResumes removes orphaned entries for non-blocked tabs.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_resume_sec",
    account: "resume@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["allowed.test"],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  await enforceFocus(41, "https://user:secret@blocked.test/private");
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:41"),
    undefined,
    "URLs with embedded credentials are never stored in session memory",
  );
  await enforceFocus(42, `https://blocked.test/${"a".repeat(9000)}`);
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:42"),
    undefined,
    "oversized URLs (>8KB) are not stored in session memory",
  );

  // Blocked navigation followed immediately by tabs.onUpdated must keep the URL.
  const blockedExactUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s";
  void enforceFocusQueued(43, blockedExactUrl);
  tabUpdatedListener(43, { url: blockedExactUrl }, { id: 43, url: blockedExactUrl });
  await settle();
  await settle();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:43"),
    blockedExactUrl,
    "tabs.onUpdated on a blocked URL does not race and wipe focusResume",
  );

  // Mismatched ?domain= on blocked.html must be refused without deleting tab 43's URL.
  const wrongDomainResume = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-focus-resume" },
      {
        id: "mock-ext-id",
        url: "chrome-extension://mock/blocked.html?domain=reddit.com",
        frameId: 0,
        tab: { id: 43, url: "chrome-extension://mock/blocked.html?domain=reddit.com" },
      },
      resolve,
    );
  });
  assert.strictEqual(
    wrongDomainResume.url,
    "",
    "mismatched ?domain= on blocked.html is refused",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:43"),
    blockedExactUrl,
    "refused mismatch leaves the real resume entry intact",
  );

  // Both tabs.onReplaced and webNavigation.onTabReplaced firing for the same
  // swap move tab 43's URL to tab 44 without losing it.
  mockTabs = [
    {
      id: 44,
      url: "chrome-extension://mock/blocked.html?domain=youtube.com",
      active: false,
    },
  ];
  tabReplacedListener(44, 43);
  webNavTabReplacedListener({ replacedTabId: 43, tabId: 44 });
  await settle();
  await settle();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:43"),
    undefined,
    "old tab ID resume entry is removed after swap",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:44"),
    blockedExactUrl,
    "replacement tab ID keeps the exact resume URL across duplicate events",
  );

  // Normal emergency stop preserves focusResume so open blocked tabs can resume.
  await new Promise((resolve) => {
    messageListener({ type: "liveit-stop-focus" }, {}, resolve);
  });
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:44"),
    blockedExactUrl,
    "normal focus stop preserves resume URLs for open blocked tabs",
  );

  // Navigating a tab to an allowed site forgets its resume entry.
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["allowed.test"],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  await enforceFocusQueued(45, "https://blocked.test/before-allowed");
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:45"),
    "https://blocked.test/before-allowed",
  );
  tabUpdatedListener(45, { url: "https://allowed.test/ok" }, { id: 45, url: "https://allowed.test/ok" });
  await settle();
  await settle();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:45"),
    undefined,
    "navigating to an allowed site clears the tab's resume URL",
  );

  // pruneFocusResumes removes orphaned entries whose tab is not on blocked.html
  // while preserving active blocked tab 44.
  await rememberFocusResume(999, "https://orphan.test/stale");
  await pruneFocusResumes();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:999"),
    undefined,
    "orphan resume entry is pruned",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:44"),
    blockedExactUrl,
    "open blocked tab resume entry survives pruning",
  );

  // Signing out (liveit-unpair) clears all ephemeral resume URLs.
  await new Promise((resolve) => {
    messageListener({ type: "liveit-unpair" }, {}, resolve);
  });
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:44"),
    undefined,
    "liveit-unpair clears ephemeral resume URLs from session memory",
  );
  mockTabs = null;

  // 38. Firefox for Android compatibility: loading background.js when
  //     browser.windows and browser.idle are undefined must not throw and
  //     must still register runtime.onMessage and answer messages.
  {
    let androidMsgListener = null;
    const mkNoop = () => ({ addListener() {}, removeListener() {} });
    const androidSandbox = {
      browser: {
        storage: {
          local: {
            async get() {
              return {};
            },
            async set() {},
            async remove() {},
          },
          session: {
            async get() {
              return {};
            },
            async set() {},
            async remove() {},
          },
        },
        runtime: {
          onInstalled: mkNoop(),
          onStartup: mkNoop(),
          onMessage: {
            addListener(fn) {
              androidMsgListener = fn;
            },
            removeListener() {},
          },
          onUpdateAvailable: mkNoop(),
          getURL: (p) => `moz-extension://android/${p}`,
          getManifest: () => ({ version: "1.0.20", host_permissions: [] }),
          id: "liveit-app@fastapicloud.dev",
        },
        alarms: {
          onAlarm: mkNoop(),
          async get() {
            return null;
          },
          create() {},
        },
        tabs: {
          onActivated: mkNoop(),
          onCreated: mkNoop(),
          onUpdated: mkNoop(),
          onRemoved: mkNoop(),
          onReplaced: mkNoop(),
          async query() {
            return [];
          },
        },
        webNavigation: {
          onBeforeNavigate: mkNoop(),
          onHistoryStateUpdated: mkNoop(),
          onReferenceFragmentUpdated: mkNoop(),
          onTabReplaced: mkNoop(),
        },
        action: {
          async setBadgeText() {},
          async setBadgeBackgroundColor() {},
          async setBadgeTextColor() {},
        },
        // windows & idle intentionally omitted (Firefox for Android has no browser.windows)
      },
      AbortController,
      URL,
      URLSearchParams,
      Date,
      Math,
      Set,
      Map,
      Promise,
      Error,
      Number,
      String,
      Array,
      Object,
      Boolean,
      JSON,
      setTimeout,
      clearTimeout,
      navigator: { userAgent: "Mozilla/5.0 (Android 14; Mobile) Firefox/142.0" },
      crypto: { randomUUID: () => "android-uuid" },
      fetch: async () => ({ ok: true, status: 200, text: async () => "{}" }),
      console,
    };
    vm.createContext(androidSandbox);
    vm.runInContext(code, androidSandbox, { filename: "background.js" });
    assert.strictEqual(
      typeof androidMsgListener,
      "function",
      "background.js registers runtime.onMessage even without browser.windows/idle",
    );
    const androidReply = await new Promise((resolve) => {
      androidMsgListener({ type: "liveit-extension-status" }, {}, resolve);
    });
    assert.strictEqual(
      androidReply.version,
      "1.0.20",
      "Firefox for Android background responds normally to messages",
    );
  }

  // 39. tab.pendingUrl || tab.url precedence: navigating from an allowed site
  //     (github.com) to a blocked page (youtube.com/watch?v=...) starts
  //     pendingUrl=blocked.html while tab.url stays github.com until commit.
  //     A racing tabs.onUpdated({ status: "loading" }) -> tick() or
  //     pruneFocusResumes() must NOT erase focusResume, and tabs.onCreated with
  //     url="about:blank" + pendingUrl=<blocked> must block immediately.
  await setSettings({
    backendUrl: "https://liveit.site",
    token: "lv1_pending",
    account: "pending@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: ["github.com"],
      backendUrl: "https://liveit.site",
      fetchedAt: Date.now(),
    },
  });
  const pendingTab = {
    id: 51,
    url: "https://github.com/org/repo",
    pendingUrl: "https://www.youtube.com/watch?v=exact123",
    active: true,
  };
  mockTabs = [pendingTab];
  const origTabUpdate = globalThis.browser.tabs.update;
  globalThis.browser.tabs.update = async (id, props) => {
    if (id === 51) pendingTab.pendingUrl = props.url;
    return origTabUpdate(id, props);
  };
  webNavBeforeListener({
    frameId: 0,
    tabId: 51,
    url: "https://www.youtube.com/watch?v=exact123",
  });
  tabUpdatedListener(51, { status: "loading" }, pendingTab);
  await settle();
  await settle();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:51"),
    "https://www.youtube.com/watch?v=exact123",
    "tick() during pending blocked.html navigation preserves exact resume URL",
  );
  await pruneFocusResumes();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:51"),
    "https://www.youtube.com/watch?v=exact123",
    "pruneFocusResumes() retains tab whose pendingUrl is blocked.html",
  );
  globalThis.browser.tabs.update = origTabUpdate;
  const updatesBeforeCreated = tabUpdates.length;
  tabCreatedListener({
    id: 52,
    url: "about:blank",
    pendingUrl: "https://blocked.test/from-window-open",
    active: false,
  });
  await settle();
  await settle();
  assert.ok(
    tabUpdates
      .slice(updatesBeforeCreated)
      .some((u) => u.id === 52 && u.props.url.includes("domain=blocked.test")),
    "tabs.onCreated enforces pendingUrl when initial tab.url is about:blank",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:52"),
    "https://blocked.test/from-window-open",
    "tabs.onCreated retains exact pendingUrl for resume",
  );
  mockTabs = null;

  // 40. HTTP 401 on GET /api/focus/lock clears the dead token, cached day
  //     summaries, and ephemeral resumes atomically so the dashboard auto-pairs;
  //     a stale 401 never clears a token paired while the request was in flight.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_revoked_focus",
    account: "revoked@example.com",
  });
  const revokedDay = dayKey();
  await browser.storage.local.set({
    [`liveit:day:${revokedDay}`]: {
      day: revokedDay,
      sites: {},
      sessions: [],
      lastSync: Date.now(),
      changedAt: Date.now(),
      summary: {
        day: revokedDay,
        total_seconds: 600,
        remote_seconds: 600,
        remote_opens: 2,
        remote_sites: [],
      },
    },
  });
  await rememberFocusResume(55, "https://blocked.test/revoked-session");
  const savedFetch401Focus = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      return {
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ detail: "Invalid or revoked device token" }),
        json: async () => ({ detail: "Invalid or revoked device token" }),
      };
    }
    return savedFetch401Focus(url, opts);
  };
  const lockAfter401 = await refreshFocusLock();
  assert.strictEqual(lockAfter401.active, false, "401 releases focus lock");
  assert.strictEqual(
    (await getSettings()).token,
    "",
    "401 on /api/focus/lock clears revoked token so dashboard can re-pair",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:55"),
    undefined,
    "401 on /api/focus/lock clears ephemeral resume URLs",
  );
  assert.strictEqual(
    (await readDay(revokedDay)).summary,
    undefined,
    "401 on /api/focus/lock drops cached cross-device day summary",
  );

  // Stale 401 must not wipe a freshly paired token.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_old_focus_tok",
    account: "stale@example.com",
  });
  let releaseStaleFocus401 = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      await new Promise((resolve) => {
        releaseStaleFocus401 = resolve;
      });
      return {
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ detail: "revoked" }),
        json: async () => ({ detail: "revoked" }),
      };
    }
    return savedFetch401Focus(url, opts);
  };
  const staleFocusP = refreshFocusLock();
  await settle();
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_new_focus_tok",
    account: "stale@example.com",
  });
  invalidateFocusRefresh();
  releaseStaleFocus401();
  await staleFocusP;
  assert.strictEqual(
    (await getSettings()).token,
    "lv1_new_focus_tok",
    "stale 401 on /api/focus/lock never clears a freshly paired token",
  );
  globalThis.fetch = savedFetch401Focus;

  // 41. Overnight laptop sleep across midnight (>5m gap): flush caps to
  //     yesterday's lastSeen, so the new day's visit MUST count opens = 1
  //     instead of showing 0 visits.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_sleep_midnight",
    account: "sleep@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  idleStateValue = "active";
  windowFocused = true;
  activeUrl = "https://overnight-sleep.example/docs";
  fakeNow = Date.parse("2099-09-01T23:45:00");
  await start("overnight-sleep.example", "overnight-sleep.example", "Work");
  fakeNow = Date.parse("2099-09-01T23:50:00");
  await tick();
  fakeNow = Date.parse("2099-09-02T08:00:00"); // 8h10m overnight sleep
  await tick();
  await settle();
  const sleepDay2 = await readDay("2099-09-02");
  assert.strictEqual(
    sleepDay2.sites["overnight-sleep.example"]?.opens,
    1,
    "waking on the next morning after overnight sleep counts 1 visit on Day 2",
  );
  assert.strictEqual(
    (await readCurrent())?.countsOpen,
    true,
    "Day 2 session after overnight sleep carries countsOpen=true",
  );
  await flush();

  // 42. Focus locks discovered via FOCUS_ALARM or liveit-pair enforce ALL open
  //     tabs (including background tabs and secondary windows), not only the
  //     single active tab.
  const savedFetchAllTabs = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("/api/focus/lock")) {
      const body = {
        active: true,
        label: "Remote focus",
        remaining_seconds: 600,
        allowed_domains: ["allowed.test"],
      };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }
    return savedFetchAllTabs(url, opts);
  };
  mockTabs = [
    { id: 60, url: "https://allowed.test/", active: true },
    { id: 61, url: "https://bg-youtube.example/watch?v=9", active: false },
  ];
  const updatesBeforeAlarm = tabUpdates.length;
  alarmListener({ name: "liveit:focus" });
  await settle();
  await settle();
  assert.ok(
    tabUpdates
      .slice(updatesBeforeAlarm)
      .some((u) => u.id === 61 && u.props.url.includes("bg-youtube.example")),
    "FOCUS_ALARM enforces already-open background tabs when a remote lock activates",
  );
  const updatesBeforePair = tabUpdates.length;
  mockTabs = [
    { id: 62, url: "https://liveit.site/app/browser", active: true },
    { id: 63, url: "https://bg-social.example/feed", active: false },
  ];
  await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: {
          backendUrl: "https://liveit.site",
          token: "lv1_pair_alltabs",
          account: "alltabs@example.com",
        },
      },
      { id: "mock-ext-id", tab: { id: 62 }, url: "https://liveit.site/app/browser", frameId: 0 },
      resolve,
    );
  });
  await settle();
  await settle();
  assert.ok(
    tabUpdates
      .slice(updatesBeforePair)
      .some((u) => u.id === 63 && u.props.url.includes("bg-social.example")),
    "liveit-pair enforces background tabs when an active focus lock exists",
  );
  globalThis.fetch = savedFetchAllTabs;
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://liveit.site",
      fetchedAt: Date.now(),
    },
  });

  // 43. onStartup prunes orphaned resumes without wiping freshly restored
  //     blocked tabs.
  await rememberFocusResume(70, "https://youtube.com/watch?v=restored");
  await rememberFocusResume(71, "https://orphan.example/gone");
  mockTabs = [
    {
      id: 70,
      url: "chrome-extension://mock/blocked.html?domain=youtube.com",
      active: true,
    },
  ];
  startupListener();
  await settle();
  await settle();
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:70"),
    "https://youtube.com/watch?v=restored",
    "onStartup preserves resume URL for a restored blocked tab",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:71"),
    undefined,
    "onStartup still prunes orphaned resume entries",
  );
  mockTabs = null;

  // 44. normalizeDomain / domainMatches support *.host wildcards and bracketed
  //     or bare IPv6 literals while still rejecting path-bearing entries.
  assert.strictEqual(domainMatches("github.com", "*.github.com"), true);
  assert.strictEqual(domainMatches("gist.github.com", "*.github.com"), true);
  assert.strictEqual(domainMatches("github.com", "*.github.com/other"), false);
  assert.strictEqual(domainMatches("[::1]", "[::1]:8180"), true);
  assert.strictEqual(domainMatches("[::1]", "::1"), true);

  // 45. Unpacked dev loopback auto-pairing: allowed on declared 7180/8180 ports
  //     ONLY when unpaired AND manifest declares those localhost host_permissions.
  await setSettings({
    backendUrl: "https://liveit.site",
    token: "",
    account: "",
  });
  manifestHostPermissions = ["http://localhost:8180/*", "https://*.liveit.site/*"];
  const devCsSettings = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-get-settings" },
      { id: "mock-ext-id", tab: { id: 80 }, url: "http://localhost:8180/app", frameId: 0 },
      resolve,
    );
  });
  assert.deepStrictEqual(
    devCsSettings.devLoopbackPorts,
    ["8180"],
    "unpacked unpaired build exposes manifest-declared dev loopback ports",
  );
  const devPairOk = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: { token: "lv1_dev_pair", account: "dev@example.com" },
      },
      { id: "mock-ext-id", tab: { id: 80 }, url: "http://localhost:8180/app/browser", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(devPairOk.ok, true, "unpacked unpaired dev origin pairs cleanly");
  assert.strictEqual(devPairOk.backendUrl, "http://localhost:8180");

  // Once paired to hosted liveit.site, localhost:8180 is rejected again.
  await setSettings({
    backendUrl: "https://liveit.site",
    token: "lv1_hosted_tok",
    account: "hosted@example.com",
  });
  const hostedCsSettings = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-get-settings" },
      { id: "mock-ext-id", tab: { id: 80 }, url: "http://localhost:8180/app", frameId: 0 },
      resolve,
    );
  });
  assert.deepStrictEqual(
    hostedCsSettings.devLoopbackPorts,
    [],
    "paired hosted build exposes zero dev loopback ports",
  );
  const hostedLocalPair = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: { token: "lv1_hijack", account: "evil@example.com" },
      },
      { id: "mock-ext-id", tab: { id: 80 }, url: "http://localhost:8180/app", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(
    hostedLocalPair.ok,
    false,
    "localhost cannot hijack an extension already paired with hosted liveit.site",
  );

  // Release build (no localhost host_permissions): rejected even when unpaired.
  await setSettings({
    backendUrl: "https://liveit.site",
    token: "",
    account: "",
  });
  manifestHostPermissions = ["https://liveit.site/*"];
  const releaseLocalPair = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: { token: "lv1_release_dev", account: "dev@example.com" },
      },
      { id: "mock-ext-id", tab: { id: 80 }, url: "http://localhost:8180/app", frameId: 0 },
      resolve,
    );
  });
  assert.strictEqual(
    releaseLocalPair.ok,
    false,
    "store release build without localhost host_permissions refuses localhost pairing",
  );

  // 46. Auto-update deferral during active focus / open blocked.html tabs:
  //     markUpdateReady() must NOT call runtime.reload() while focus is active
  //     or blocked tabs are still open, then applies on SYNC_ALARM once clear.
  reloadCalls = 0;
  await setSettings({ autoUpdate: true, token: "", account: "" });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Focus",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: [],
      backendUrl: "https://liveit.site",
      fetchedAt: Date.now(),
    },
  });
  mockTabs = [
    {
      id: 90,
      url: "chrome-extension://mock/blocked.html?domain=youtube.com",
      active: true,
    },
  ];
  await markUpdateReady();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.strictEqual(
    reloadCalls,
    0,
    "auto-update defers reload while focus lock is active",
  );
  assert.strictEqual(
    await getUpdateReady(),
    true,
    "deferred update stays flagged as ready",
  );
  // Lock ends, but blocked.html tab is still releasing -> still defer.
  await browser.storage.local.set({
    "liveit:focus": {
      active: false,
      label: "Focus",
      endsAtEpochMs: null,
      allowedDomains: [],
      backendUrl: "https://liveit.site",
      fetchedAt: Date.now(),
    },
  });
  alarmListener({ name: "liveit:sync" });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.strictEqual(
    reloadCalls,
    0,
    "auto-update keeps deferring while a blocked.html tab is still open",
  );
  // Once blocked tabs have released, SYNC_ALARM applies the deferred update.
  mockTabs = [{ id: 90, url: "https://www.youtube.com/watch?v=exact123", active: true }];
  alarmListener({ name: "liveit:sync" });
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.strictEqual(
    reloadCalls,
    1,
    "deferred auto-update applies once focus ends and no blocked tabs remain",
  );
  mockTabs = null;

  {
  // 47. view-source: wrappers are resolved to their inner http(s) URL for
  //     focus enforcement, so they cannot bypass a blocked site.
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_view_source",
    account: "view@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  const updatesBeforeViewSource = tabUpdates.length;
  const viewBlocked = await enforceFocus(
    92,
    "view-source:https://www.youtube.com/watch?v=abc123",
  );
  assert.strictEqual(
    viewBlocked,
    true,
    "view-source of a blocked site must be blocked",
  );
  assert.ok(
    tabUpdates
      .slice(updatesBeforeViewSource)
      .some(
        (entry) =>
          entry.id === 92 &&
          String(entry.props.url).startsWith(
            "chrome-extension://mock/blocked.html",
          ) &&
          String(entry.props.url).includes("domain=youtube.com"),
      ),
    "view-source navigation is redirected to the focus blocked page",
  );
  assert.strictEqual(
    sessionStorage.get("liveit:focusResume:92"),
    "https://www.youtube.com/watch?v=abc123",
    "blocked view-source keeps the inner URL as the safe resume target",
  );
  sessionStorage.delete("liveit:focusResume:92");

  // 48. Emergency stop lifts the local lock immediately even while the server
  //     PUT is still hanging (previously blocked until the 10s timeout).
  await setSettings({
    backendUrl: "https://backend.test",
    token: "lv1_stop_fast",
    account: "stop@example.com",
  });
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  const originalFetch = globalThis.fetch;
  let resolveStopFetch = null;
  let stopFetchStarted = 0;
  globalThis.fetch = (url, options = {}) => {
    if (String(url).includes("/api/focus/lock")) {
      stopFetchStarted += 1;
      return new Promise((resolve) => {
        resolveStopFetch = resolve;
      });
    }
    return originalFetch(url, options);
  };
  const stopResultPromise = new Promise((resolve) => {
    messageListener({ type: "liveit-stop-focus" }, { id: "mock-ext-id" }, resolve);
  });
  await settle();
  assert.strictEqual(stopFetchStarted, 1, "stop still asks the server");
  assert.strictEqual(
    storage.get("liveit:focus")?.active,
    false,
    "emergency stop releases the local block before the server responds",
  );
  resolveStopFetch({
    ok: true,
    status: 200,
    statusText: "OK",
    headers: {},
    async text() {
      return "{}";
    },
  });
  const stopFastResult = await stopResultPromise;
  assert.strictEqual(
    stopFastResult.ok,
    true,
    "stop reports success once server confirms",
  );
  globalThis.fetch = originalFetch;

  // 49. Manual Restart to update is refused while focus is active (the
  //     automatic path already defers); reload must not tear down focus tabs.
  await browser.storage.local.set({
    "liveit:focus": {
      active: true,
      label: "Deep work",
      endsAtEpochMs: Date.now() + 600_000,
      allowedDomains: [],
      backendUrl: "https://backend.test",
      fetchedAt: Date.now(),
    },
  });
  const reloadsBeforeManualUpdate = reloadCalls;
  const blockedManualUpdate = await new Promise((resolve) => {
    messageListener(
      { type: "liveit-apply-update" },
      { id: "mock-ext-id" },
      resolve,
    );
  });
  assert.deepStrictEqual(
    blockedManualUpdate,
    { ok: false, reason: "focus-active" },
    "manual update restart is blocked during an active focus lock",
  );
  assert.strictEqual(
    reloadCalls,
    reloadsBeforeManualUpdate,
    "no extension reload happens while focus blocks are active",
  );

  // 50. Pairing enforces an active focus lock immediately, without waiting
  //     for the browser ingest upload to finish.
  await setSettings({
    backendUrl: "https://liveit.site",
    token: "",
    account: "",
  });
  mockTabs = [
    {
      id: 101,
      url: "https://www.youtube.com/watch?v=stalled-sync",
      active: false,
    },
  ];
  const updatesBeforePair = tabUpdates.length;
  let focusFetchCount = 0;
  let ingestStarted = false;
  let resolveIngest = null;
  globalThis.fetch = (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes("/api/focus/lock")) {
      focusFetchCount += 1;
      const body = {
        active: true,
        label: "Deep work",
        remaining_seconds: 300,
        ends_at_epoch_ms: Date.now() + 300_000,
        allowed: [],
        allowed_domains: [],
      };
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        headers: {},
        async text() {
          return JSON.stringify(body);
        },
      });
    }
    if (textUrl.includes("/api/ingest/browser")) {
      ingestStarted = true;
      return new Promise((resolve) => {
        resolveIngest = resolve;
      });
    }
    return originalFetch(url, options);
  };
  const pairReply = await new Promise((resolve) => {
    messageListener(
      {
        type: "liveit-pair",
        payload: {
          token: "lv1_pair_focus",
          account: "pair-focus@example.com",
        },
      },
      {
        id: "mock-ext-id",
        tab: { id: 80, url: "https://liveit.site/app/browser" },
        url: "https://liveit.site/app/browser",
        frameId: 0,
      },
      resolve,
    );
  });
  assert.strictEqual(pairReply.ok, true, "pair succeeds");
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (
      focusFetchCount > 0 &&
      tabUpdates
        .slice(updatesBeforePair)
        .some((entry) => entry.id === 101)
    ) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(ingestStarted, "pair starts the ingest upload");
  assert.ok(focusFetchCount > 0, "pair fetches the focus lock without waiting");
  assert.ok(
    tabUpdates
      .slice(updatesBeforePair)
      .some(
        (entry) =>
          entry.id === 101 &&
          String(entry.props.url).startsWith(
            "chrome-extension://mock/blocked.html",
          ),
      ),
    "already-open blocked tab is enforced before the stalled sync finishes",
  );
  resolveIngest({
    ok: true,
    status: 200,
    statusText: "OK",
    headers: {},
    async text() {
      return "{}";
    },
  });
  await settle();
  globalThis.fetch = originalFetch;
  mockTabs = null;
  }

  // 51. Bursts of rapid events coalesce into one pending tick, so a flood of
  //     tab/update events cannot build a backlog that delays site attribution.
  {
    await settle();
    const originalTick = globalThis.tick;
    let tickCalls = 0;
    globalThis.tick = async () => {
      tickCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
    };
    assert.strictEqual(typeof globalThis.scheduleTick, "function");
    globalThis.scheduleTick();
    globalThis.scheduleTick();
    globalThis.scheduleTick();
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.strictEqual(
      tickCalls,
      1,
      "three rapid scheduleTick calls run only one queued tick",
    );
    await settle();
    globalThis.tick = originalTick;
  }

  // 52. Popup status polling only refreshes the focus lock when its cached
  //     copy is stale, instead of hitting the endpoint every 2.5 seconds.
  {
    await setSettings({
      backendUrl: "https://backend.test",
      token: "lv1_status_throttle",
      account: "status-throttle@example.com",
    });
    await browser.storage.local.set({
      "liveit:focus": {
        active: false,
        label: "Focus",
        endsAtEpochMs: null,
        allowedDomains: [],
        backendUrl: "https://backend.test",
        fetchedAt: Date.now(),
      },
    });
    await settle();
    const savedFetch = globalThis.fetch;
    let focusFetches = 0;
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes("/api/focus/lock")) focusFetches += 1;
      return savedFetch(url, options);
    };
    await status();
    await settle();
    assert.strictEqual(
      focusFetches,
      0,
      "fresh cached focus lock avoids a network refresh during status polling",
    );
    storage.set("liveit:focus", {
      ...storage.get("liveit:focus"),
      fetchedAt: 1,
    });
    await status();
    await settle();
    assert.strictEqual(
      focusFetches,
      1,
      "stale cached focus lock triggers one background refresh",
    );
    globalThis.fetch = savedFetch;
  }

  console.log("tracking tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
