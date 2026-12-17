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
let messageListener = null;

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
  },
  runtime: {
    onInstalled: mkListener(),
    onStartup: mkListener(),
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
    getManifest: () => ({ version: manifestVersion }),
  },
  alarms: {
    onAlarm: mkListener(),
    async get() {
      return null;
    },
    create() {},
  },
  tabs: {
    onActivated: mkListener(),
    onCreated: mkListener(),
    onUpdated: mkListener(),
    onRemoved: mkListener(),
    async query() {
      return [{ id: 1, url: activeUrl, active: true, audible: tabAudible }];
    },
    async get(id) {
      return { id, url: activeUrl, active: true, audible: tabAudible };
    },
    async update(id, props) {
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
  webNavigation: { onBeforeNavigate: mkListener() },
  action: {
    async setBadgeText() {},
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
  //    network round-trip; allowlisted sites and loopback are left alone.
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
    await enforceFocus(6, "https://allowed.test/some/page"),
    false,
    "allowlisted domain passes",
  );
  assert.strictEqual(
    await enforceFocus(7, "http://[::1]:8180/"),
    false,
    "IPv6 loopback is skipped",
  );
  assert.strictEqual(
    fetchLog.length,
    fetchesBefore,
    "enforcement never waits on the network",
  );
  assert.strictEqual(
    tabUpdates.length,
    updatesBefore + 1,
    "only the blocked tab is replaced",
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
  const baseFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (!gated && String(url).includes("/api/ingest/browser")) {
      gated = true;
      await new Promise((resolve) => {
        releaseFetch = resolve;
      });
    }
    return baseFetch(url, options);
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
  globalThis.fetch = baseFetch;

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

  console.log("tracking tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
