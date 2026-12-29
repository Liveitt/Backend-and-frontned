#!/usr/bin/env node
/**
 * Runs bridge.js against a mocked page/extension to prove the trust rules that
 * keep the dashboard in control of the extension:
 *
 *   1. the presence ping is answered on every page, public ones included;
 *   2. state-changing commands (pair, focus, sync) are honoured only from the
 *      signed-in dashboard (/app), never from a public page on the same origin;
 *   3. unpair — the protective command fired during logout before the SPA
 *      navigates off /app — is honoured from any path, because its postMessage
 *      task races that navigation;
 *   4. a page on a foreign tenant of the shared hosted domain is rejected.
 *
 * Run from extension/:  node tests/bridge.test.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "bridge.js"), "utf8");

// Each scenario runs bridge.js in its own context so its top-level `const ext`
// (and the module-level listeners/state) start fresh every time.
function newBridge(hostname, pathname, options = {}) {
  const runtimeCalls = [];
  const sentToPage = [];
  const handlers = {};
  const origin = options.origin || `https://${hostname}`;
  let backendUrl = options.backendUrl || "https://liveit.site";
  let devLoopbackPorts = options.devLoopbackPorts;
  let failSettingsOnce = Boolean(options.failSettingsOnce);

  const win = {
    location: { hostname, pathname, origin },
    addEventListener(type, fn) {
      (handlers[type] || (handlers[type] = [])).push(fn);
    },
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    postMessage(message, targetOrigin) {
      sentToPage.push({ ...message, _targetOrigin: targetOrigin });
    },
  };

  const sandbox = {
    window: win,
    document: { documentElement: { dataset: {} } },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    Promise,
    URL,
    URLSearchParams,
    console,
    browser: {
      runtime: {
        async sendMessage(message) {
          runtimeCalls.push(message);
          if (message.type === "liveit-get-settings" && failSettingsOnce) {
            failSettingsOnce = false;
            throw new Error("worker waking");
          }
          if (message.type === "liveit-get-settings") {
            return devLoopbackPorts !== undefined
              ? { ok: true, backendUrl, devLoopbackPorts }
              : { ok: true, backendUrl };
          }
          return { ok: true, backendUrl };
        },
      },
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "bridge.js" });

  const fire = async (data, extra = {}) => {
    const event = { source: win, origin, data, ...extra };
    await Promise.all((handlers.message || []).map((fn) => fn(event)));
    // Drain the handler's post-sendMessage `.then` callbacks.
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  return {
    win,
    runtimeCalls,
    sentToPage,
    fire,
    setBackendUrl(next) {
      backendUrl = next;
    },
  };
}

(async () => {
  // 1. Ping is answered even on a public page ("/"), before any trust/path gate.
  let bridge = newBridge("liveit.site", "/");
  await bridge.fire({ type: "liveit-ping" });
  assert.ok(
    bridge.sentToPage.some((m) => m.type === "liveit-pong"),
    "public page still gets a pong so detection works everywhere",
  );

  // 2. pair from a public page is refused (nothing reaches the extension).
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "x", account: "a@b.c" },
  });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "pair is gated to /app and never forwarded from a public page",
  );

  // 3. sync / focus-now from a public page are likewise refused.
  await bridge.fire({ type: "liveit-sync-now" });
  await bridge.fire({ type: "liveit-focus-now" });
  await bridge.fire({ type: "liveit-extension-status" });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "sync, focus and status are gated to /app too",
  );

  // 4. unpair from a public page IS forwarded — the logout handler posts it
  //    synchronously, before setUser(null) navigates the tab off /app.
  await bridge.fire({ type: "liveit-unpair" });
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-unpair"),
    "unpair is honoured from any path so a racing navigation cannot strand it",
  );

  // 5. On /app, the state-changing commands are forwarded normally.
  bridge = newBridge("liveit.site", "/app/settings");
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "x", account: "a@b.c" },
  });
  await bridge.fire({ type: "liveit-sync-now" });
  await bridge.fire({ type: "liveit-focus-now" });
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-pair"),
    "pair works from the dashboard",
  );
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-sync"),
    "sync-now maps to the extension's liveit-sync message",
  );
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-focus-now"),
    "focus-now works from the dashboard",
  );

  // 6. A foreign tenant on the shared hosted domain is rejected even from
  //    /app — origin trust alone must not let another account drive us.
  bridge = newBridge("someone-else.liveit.site", "/app");
  await bridge.fire({ type: "liveit-unpair" });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "subdomains of the hosted domain are not trusted, regardless of path",
  );

  // 7. Loopback pages are only trusted when paired with a loopback backend on
  //    the same port: another local dev server must not drive the extension.
  bridge = newBridge("localhost", "/app/settings", {
    origin: "http://localhost:8180",
    backendUrl: "https://liveit.site",
  });
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    0,
    "a local page cannot drive an extension paired with the hosted backend",
  );

  bridge = newBridge("localhost", "/app/settings", {
    origin: "http://localhost:8180",
    backendUrl: "http://127.0.0.1:8180",
  });
  await bridge.fire({ type: "liveit-sync-now" });
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-sync"),
    "a loopback alias on the paired backend's port is trusted",
  );

  bridge = newBridge("localhost", "/app/settings", {
    origin: "http://localhost:7180",
    backendUrl: "http://localhost:8180",
  });
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    0,
    "a local page on a different port is not the paired backend",
  );

  // 8. Unrelated window messages (including bridge's own -done replies) never
  //    trigger a liveit-get-settings IPC round-trip.
  bridge = newBridge("localhost", "/app/browser", {
    origin: "http://localhost:8180",
    backendUrl: "http://localhost:8180",
  });
  await bridge.fire({ type: "liveit-sync-done", ok: true });
  await bridge.fire({ type: "vite-hmr-ping" });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "unknown messages and bridge replies do not query extension settings",
  );

  // 9. A transient settings lookup failure does not permanently poison the tab,
  //    and changing backendUrl in Options takes effect without a page reload.
  bridge = newBridge("localhost", "/app/settings", {
    origin: "http://localhost:8180",
    backendUrl: "https://liveit.site",
    failSettingsOnce: true,
  });
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    0,
    "transient settings error refuses the command safely",
  );
  bridge.setBackendUrl("http://localhost:8180");
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    1,
    "updating backendUrl in Options enables the already-open tab immediately",
  );
  bridge.setBackendUrl("https://liveit.site");
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    1,
    "moving backendUrl away immediately revokes trust from the old origin",
  );

  // 10. All replies use concrete window.location.origin (never "*") and
  //     mismatched event.origin messages are ignored.
  bridge = newBridge("liveit.site", "/app/browser");
  await bridge.fire({ type: "liveit-ping" });
  assert.strictEqual(
    bridge.sentToPage[0]?._targetOrigin,
    "https://liveit.site",
    "bridge replies target window.location.origin rather than wildcard *",
  );
  await bridge.fire({ type: "liveit-sync-now" }, { origin: "https://evil.example" });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "messages with a mismatched event.origin are ignored",
  );

  // 11. Unpacked dev builds (declaring devLoopbackPorts while unpaired) allow
  //     initial liveit-extension-status and liveit-pair from declared localhost
  //     dev ports only, while blocking sync/focus/unpair and undeclared ports.
  bridge = newBridge("localhost", "/app/browser", {
    origin: "http://localhost:8180",
    backendUrl: "https://liveit.site",
    devLoopbackPorts: ["7180", "8180"],
  });
  await bridge.fire({ type: "liveit-extension-status" });
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "lv1_dev", account: "dev@example.com" },
  });
  await bridge.fire({ type: "liveit-sync-now" });
  await bridge.fire({ type: "liveit-focus-now" });
  await bridge.fire({ type: "liveit-unpair" });
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-extension-status"),
    "unpacked unpaired dev origin can query status to bootstrap pairing",
  );
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-pair"),
    "unpacked unpaired dev origin can pair on declared dev port",
  );
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) =>
      ["liveit-sync", "liveit-focus-now", "liveit-unpair"].includes(m.type),
    ).length,
    0,
    "non-pair commands stay blocked until paired to the loopback origin",
  );

  // Undeclared local port (e.g. 5173) is refused even for liveit-pair.
  bridge = newBridge("localhost", "/app/browser", {
    origin: "http://localhost:5173",
    backendUrl: "https://liveit.site",
    devLoopbackPorts: ["7180", "8180"],
  });
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "lv1_dev", account: "dev@example.com" },
  });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-pair").length,
    0,
    "undeclared loopback port cannot pair even when unpaired",
  );

  // Already paired to hosted (devLoopbackPorts empty): localhost:8180 refused.
  bridge = newBridge("localhost", "/app/browser", {
    origin: "http://localhost:8180",
    backendUrl: "https://liveit.site",
    devLoopbackPorts: [],
  });
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "lv1_hijack", account: "evil@example.com" },
  });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-pair").length,
    0,
    "paired hosted install refuses localhost pairing hijack",
  );

  // 12. A public page that history.pushState()s to /app must not become the
  //     dashboard: the bridge remembers its initial route from document_start.
  bridge = newBridge("liveit.site", "/privacy");
  bridge.win.location.pathname = "/app";
  await bridge.fire({
    type: "liveit-pair",
    payload: { token: "lv1_attacker", account: "attacker@example.com" },
  });
  await bridge.fire({ type: "liveit-sync-now" });
  await bridge.fire({ type: "liveit-focus-now" });
  await bridge.fire({ type: "liveit-extension-status" });
  assert.strictEqual(
    bridge.runtimeCalls.length,
    0,
    "a public page cannot pushState(/app) to drive the extension",
  );
  await bridge.fire({ type: "liveit-unpair" });
  assert.ok(
    bridge.runtimeCalls.some((m) => m.type === "liveit-unpair"),
    "unpair remains allowed even after a public page changes its path",
  );

  // An SPA that loaded under /app still loses privileges after navigating to a
  // public route, and regains them only after returning to /app.
  bridge = newBridge("liveit.site", "/app/browser");
  bridge.win.location.pathname = "/privacy";
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    0,
    "an /app document navigated to a public route is not trusted",
  );
  bridge.win.location.pathname = "/app/browser";
  await bridge.fire({ type: "liveit-sync-now" });
  assert.strictEqual(
    bridge.runtimeCalls.filter((m) => m.type === "liveit-sync").length,
    1,
    "returning to /app in the same SPA restores privileged commands",
  );

  console.log("bridge tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
