#!/usr/bin/env node
/**
 * Proves the options page still reports today's totals, connection state and
 * update preferences after the manual connection form was removed.
 *
 * Run from extension/: node tests/options.test.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeElement(id) {
  const listeners = {};
  return {
    id,
    value: "",
    checked: false,
    textContent: "",
    href: "",
    disabled: false,
    style: {},
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    async click() {
      if (listeners.click) await listeners.click();
    },
    async change() {
      if (listeners.change) await listeners.change();
    },
  };
}

function makePage(initialSettings, options = {}) {
  const elements = new Map();
  const ids = [
    "status",
    "total",
    "current",
    "range",
    "lastSync",
    "dashboard",
    "sync",
    "connectionStatus",
    "autoUpdate",
    "checkUpdate",
    "applyUpdate",
    "updateStatus",
    "version",
  ];
  for (const id of ids) elements.set(id, makeElement(id));
  const removedIds = [
    "backendUrl",
    "token",
    "save",
    "setupGuide",
    "setupDashboardLink",
  ];
  const requestedIds = new Set();

  const sent = [];
  let settings = { ...initialSettings };
  let statusReply = options.statusReply || {
    tokenSet: Boolean(settings.token),
    backendUrl: settings.backendUrl || "https://liveit.site",
    totalMinutes: 45,
    current: { label: "GitHub", minutes: 20 },
    firstOpen: "2026-12-23T09:00:00Z",
    lastClose: "2026-12-23T09:45:00Z",
    lastSync: "2026-12-23T09:44:00Z",
    version: "1.0.17",
    autoUpdate: settings.autoUpdate !== false,
    updateReady: false,
  };
  let syncReply = options.syncReply || { ok: true, sites: 1, minutes: 2 };
  let onChanged = null;
  let intervalFn = null;
  const document = {
    activeElement: null,
    getElementById(id) {
      requestedIds.add(id);
      return elements.get(id) || null;
    },
  };
  const ext = {
    storage: {
      local: {
        async get(key) {
          return { [key]: settings };
        },
      },
      onChanged: {
        addListener(fn) {
          onChanged = fn;
        },
      },
    },
    runtime: {
      async sendMessage(message) {
        sent.push(message);
        if (message.type === "liveit-status") {
          return { ...statusReply, tokenSet: Boolean(settings.token) };
        }
        if (message.type === "liveit-settings") {
          settings = { ...settings, ...(message.settings || {}) };
          return { ...settings };
        }
        if (message.type === "liveit-sync") {
          return syncReply;
        }
        return { ok: true };
      },
    },
  };

  const sandbox = {
    browser: ext,
    document,
    URL,
    console,
    setInterval(fn) {
      intervalFn = fn;
    },
    clearInterval() {},
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, "..", "options.js"), "utf8");
  vm.runInContext(code, sandbox, { filename: "options.js" });
  for (const id of removedIds) {
    assert.strictEqual(
      requestedIds.has(id),
      false,
      `removed options element ${id} must not be queried`,
    );
  }
  return {
    elements,
    sent,
    getSettings: () => settings,
    setSyncReply(next) {
      syncReply = next;
    },
    setStatusReply(next) {
      statusReply = next;
    },
    emitStorageChange(next) {
      settings = { ...next };
      assert.ok(onChanged, "options must listen for storage changes");
      onChanged({ "liveit:settings": { newValue: { ...next } } }, "local");
    },
    async tick() {
      if (intervalFn) await intervalFn();
      await flush();
    },
  };
}

(async () => {
  const page = makePage({
    backendUrl: "https://liveit.site",
    token: "paired-token",
    account: "user@example.com",
    autoUpdate: true,
  });
  await flush();
  await flush();

  // Today's totals and connection state render from the background status.
  assert.strictEqual(page.elements.get("total").textContent, "45m");
  assert.strictEqual(
    page.elements.get("current").textContent,
    "GitHub · 20m",
  );
  assert.strictEqual(
    page.elements.get("dashboard").href,
    "https://liveit.site/app/browser",
  );
  assert.strictEqual(page.elements.get("version").textContent, "v1.0.17");
  assert.strictEqual(
    page.elements.get("connectionStatus").textContent,
    "Connected. This browser is syncing.",
  );

  // Turning automatic updates off saves only the preference.
  page.sent.length = 0;
  page.elements.get("autoUpdate").checked = false;
  await page.elements.get("autoUpdate").change();
  const saved = page.sent.find((message) => message.type === "liveit-settings");
  assert.ok(saved, "toggling auto-update must send settings");
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(saved.settings)),
    { autoUpdate: false },
  );
  assert.strictEqual(
    page.elements.get("updateStatus").textContent,
    "Automatic updates are off — you will be asked before restarting.",
  );

  // Pairing or unpairing elsewhere updates the checkbox and connection text.
  page.emitStorageChange({
    backendUrl: "https://liveit.site",
    token: "",
    account: "",
    autoUpdate: true,
  });
  assert.strictEqual(page.elements.get("autoUpdate").checked, true);
  await page.tick();
  assert.strictEqual(
    page.elements.get("connectionStatus").textContent,
    "Not connected yet. Open the Liveit dashboard while signed in — this browser connects automatically.",
  );

  // A sync failure is surfaced without being hidden by the next status poll.
  page.setSyncReply({ ok: false, reason: "Failed to fetch" });
  await page.elements.get("sync").click();
  assert.strictEqual(
    page.elements.get("status").textContent,
    "Sync failed: Failed to fetch",
  );
  await page.tick();
  assert.strictEqual(
    page.elements.get("status").textContent,
    "Sync failed: Failed to fetch",
  );

  // Update check handles a ready update when automatic updates are off.
  page.setStatusReply({
    version: "1.0.17",
    autoUpdate: false,
    updateReady: true,
    totalMinutes: 0,
    current: null,
    firstOpen: null,
    lastClose: null,
    lastSync: null,
    backendUrl: "https://liveit.site",
  });
  await page.tick();
  assert.strictEqual(
    page.elements.get("applyUpdate").style.display,
    "inline-block",
  );

  console.log("options tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
