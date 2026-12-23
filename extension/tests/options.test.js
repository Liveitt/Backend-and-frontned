#!/usr/bin/env node
/**
 * Proves the options page keeps a typed credential when settings change
 * elsewhere (for example the dashboard pairing this browser while the options
 * tab is open), while untouched fields still follow storage.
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
    "backendUrl",
    "token",
    "save",
    "connectionStatus",
    "setupGuide",
    "setupDashboardLink",
    "autoUpdate",
    "checkUpdate",
    "applyUpdate",
    "updateStatus",
    "version",
  ];
  for (const id of ids) elements.set(id, makeElement(id));
  elements.get("setupGuide").style.display = "none";

  const sent = [];
  let settings = { ...initialSettings };
  let syncReply = options.syncReply || { ok: true, sites: 1, minutes: 2 };
  let onChanged = null;
  let intervalFn = null;
  const document = {
    activeElement: null,
    getElementById(id) {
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
    permissions: {
      async request() {
        return true;
      },
    },
    runtime: {
      async sendMessage(message) {
        sent.push(message);
        if (message.type === "liveit-status") {
          return {
            tokenSet: Boolean(settings.token),
            backendUrl: settings.backendUrl || "https://liveit.site",
            totalMinutes: 0,
            current: null,
            lastSync: null,
            version: "test",
            autoUpdate: settings.autoUpdate !== false,
          };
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
  return {
    elements,
    sent,
    getSettings: () => settings,
    setSyncReply(next) {
      syncReply = next;
    },
    emitStorageChange(next) {
      settings = { ...next };
      assert.ok(onChanged, "options must listen for storage changes");
      onChanged(
        { "liveit:settings": { newValue: { ...next } } },
        "local",
      );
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
    token: "old-token",
    account: "user@example.com",
    autoUpdate: true,
  });
  await flush();
  await flush();
  assert.strictEqual(page.elements.get("token").value, "old-token");

  // 1. A draft token survives an external pairing update even after the field
  //    has lost focus, and Save still submits that draft.
  const tokenInput = page.elements.get("token");
  tokenInput.value = "draft-token";
  page.emitStorageChange({
    backendUrl: "https://liveit.site",
    token: "paired-elsewhere",
    account: "user@example.com",
    autoUpdate: false,
  });
  assert.strictEqual(
    tokenInput.value,
    "draft-token",
    "blurred draft credential must not be overwritten",
  );
  assert.strictEqual(page.elements.get("autoUpdate").checked, false);
  page.sent.length = 0;
  await page.elements.get("save").click();
  const saved = page.sent.find((message) => message.type === "liveit-settings");
  assert.ok(saved, "Save must send settings");
  assert.strictEqual(saved.settings.token, "draft-token");
  assert.strictEqual("backendUrl" in saved.settings, false);
  assert.strictEqual(saved.settings.autoUpdate, false);
  assert.strictEqual(page.getSettings().token, "draft-token");

  // 2. An untouched field still follows storage, and Save does not resend it.
  page.emitStorageChange({
    backendUrl: "https://liveit.site",
    token: "paired-again",
    account: "user@example.com",
    autoUpdate: true,
  });
  assert.strictEqual(tokenInput.value, "paired-again");
  page.sent.length = 0;
  await page.elements.get("save").click();
  const idleSave = page.sent.find(
    (message) => message.type === "liveit-settings",
  );
  assert.ok(idleSave);
  assert.strictEqual("token" in idleSave.settings, false);
  assert.strictEqual("backendUrl" in idleSave.settings, false);

  // 3. When saving a custom backend fails its immediate sync (e.g. host
  //    permission denied or unreachable backend), the error is surfaced in
  //    #status and the setup dashboard link updates to the new origin.
  page.elements.get("backendUrl").value = "https://selfhosted.example";
  page.setSyncReply({ ok: false, reason: "Failed to fetch" });
  await page.elements.get("save").click();
  assert.strictEqual(
    page.elements.get("setupDashboardLink").href,
    "https://selfhosted.example/app/browser",
    "setup dashboard link updates after saving a new backend URL",
  );
  assert.strictEqual(
    page.elements.get("status").textContent,
    "Sync failed: Failed to fetch",
    "post-save sync failure is surfaced to the user",
  );

  // 4. Saving without a token keeps its confirmation even though Save calls
  //    refresh() immediately and the periodic poll runs afterwards.
  page.elements.get("token").value = "";
  await page.elements.get("save").click();
  assert.strictEqual(
    page.elements.get("connectionStatus").textContent,
    "Saved without a token. Connect from the dashboard or paste one below.",
    "save-without-token notice stays after the immediate refresh",
  );
  await page.tick();
  assert.strictEqual(
    page.elements.get("connectionStatus").textContent,
    "Saved without a token. Connect from the dashboard or paste one below.",
    "periodic status poll must not overwrite the save notice",
  );
  console.log("options tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
