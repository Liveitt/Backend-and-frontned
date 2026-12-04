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
let activeUrl = "https://ideaproof.io/article";
let windowFocused = true;
let idleStateValue = "active";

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
    onMessage: mkListener(),
    getURL: (p) => `chrome-extension://mock/${p}`,
    getManifest: () => ({ version: "test" }),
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
      return [{ id: 1, url: activeUrl, active: true }];
    },
    async get(id) {
      return { id, url: activeUrl, active: true };
    },
    async update() {},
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
  return {
    ok: true,
    status: 200,
    async json() {
      return { active: false, allowed: [], allowed_domains: [] };
    },
  };
};

// --- load the real service worker ----------------------------------------
const code = fs.readFileSync(
  path.join(__dirname, "..", "background.js"),
  "utf8",
);
vm.runInThisContext(code, { filename: "background.js" });

for (const fn of ["start", "flush", "tick", "performSync", "readDay", "readCurrent", "dayKey", "setSettings"]) {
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

  // 3. Nothing changed → the next sync is skipped, not re-uploaded.
  const before = ingests().length;
  await performSync(day);
  const second = await performSync(day);
  assert.strictEqual(second.skipped, true, "unchanged sync is skipped");
  assert.strictEqual(ingests().length, before, "skipped sync sends nothing");

  // 4. An open session's elapsed minutes appear in the payload.
  await start("news.example", "news.example", "News");
  fakeNow += 120_000;
  await tick();
  await performSync(day);
  const liveSite = ingests()
    .pop()
    .body.sites.find((s) => s.domain === "news.example");
  assert.strictEqual(liveSite.minutes, 2, "live session minutes in payload");

  // 5. An idle tick closes and records the open session.
  idleStateValue = "idle";
  await tick();
  await settle();
  assert.strictEqual(await readCurrent(), null, "idle flush closes the session");
  data = await readDay(day);
  assert.strictEqual(data.sites["news.example"].minutes, 2, "idle span recorded");

  console.log("tracking tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
