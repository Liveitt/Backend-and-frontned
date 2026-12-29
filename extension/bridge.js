// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

// Capture the document's initial route at document_start. A script on a
// public page cannot turn itself into the dashboard by calling
// history.pushState("/app") after load.
const loadedUnderApp =
  window.location.pathname === "/app" ||
  window.location.pathname.startsWith("/app/");

// Tell the dashboard that the real extension is running here. The page uses
// this to gate focus mode and to prioritise the download on first visit.
document.documentElement.dataset.liveitExtension = "1";
window.dispatchEvent(new Event("liveit-extension-ready"));

const HOSTED_HOSTS = new Set(["liveit.site", "liveit.fastapicloud.dev"]);
const BRIDGE_COMMANDS = new Set([
  "liveit-extension-status",
  "liveit-pair",
  "liveit-unpair",
  "liveit-focus-now",
  "liveit-sync-now",
]);

/**
 * Only the real Liveit dashboard may drive the extension.
 *
 * The content script also runs on the shared `*.fastapicloud.dev` host and
 * on `*.liveit.site`; another tenant on either could otherwise post
 * `liveit-pair` and re-point the extension's backend (or read the account
 * status). Only the exact hosted app, localhost and the configured backend
 * origin are trusted; a self-hosted build includes its own origin in the
 * manifest and pairs the same way as the hosted dashboard.
 */
function isLoopbackHost(host) {
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    host.endsWith(".localhost")
  );
}

function portOf(url) {
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

const DEV_PAIR_COMMANDS = new Set(["liveit-extension-status", "liveit-pair"]);

async function isTrustedPage(commandType = "") {
  const host = window.location.hostname.toLowerCase();
  if (HOSTED_HOSTS.has(host)) return true;
  if (host.endsWith(".fastapicloud.dev") || host.endsWith(".liveit.site")) {
    return false;
  }
  // Read the configured backend origin fresh on non-hosted pages so a
  // settings change in Options (or a transient service-worker wake error)
  // takes effect immediately without requiring a full page reload.
  let configuredOrigin = "";
  let devLoopbackPorts = [];
  try {
    const value = await ext.runtime.sendMessage({
      type: "liveit-get-settings",
    });
    configuredOrigin = value?.backendUrl
      ? new URL(value.backendUrl).origin
      : "";
    if (Array.isArray(value?.devLoopbackPorts)) {
      devLoopbackPorts = value.devLoopbackPorts;
    }
  } catch {
    return false;
  }
  let page;
  try {
    page = new URL(window.location.origin);
  } catch {
    return false;
  }
  // Unpacked dev builds expose manifest-declared loopback dev ports only while
  // unpaired, allowing initial auto-pairing without weakening hosted installs.
  if (
    DEV_PAIR_COMMANDS.has(commandType) &&
    page.protocol === "http:" &&
    isLoopbackHost(page.hostname.toLowerCase()) &&
    devLoopbackPorts.includes(portOf(page))
  ) {
    return true;
  }
  if (!configuredOrigin) return false;
  if (page.origin === configuredOrigin) return true;
  // A self-hosted backend paired with the dashboard may be reached through
  // any loopback alias, but only on the paired backend's own port. Another
  // local server on a different port is a different origin and must not be
  // able to drive the extension.
  try {
    const backend = new URL(configuredOrigin);
    return (
      isLoopbackHost(page.hostname) &&
      isLoopbackHost(backend.hostname) &&
      portOf(page) === portOf(backend)
    );
  } catch {
    return false;
  }
}

function postToPage(message) {
  const targetOrigin =
    window.location.origin && window.location.origin !== "null"
      ? window.location.origin
      : null;
  if (!targetOrigin) return;
  window.postMessage(message, targetOrigin);
}

// The Liveit dashboard asks for a fresh sync when it loads or refreshes.
// The page can't call the extension directly, so this content script bridges
// the request and reports back when the sync finishes.
window.addEventListener("message", async (event) => {
  if (event.source !== window) return;
  if (event.origin && event.origin !== window.location.origin) return;

  if (event.data?.type === "liveit-ping") {
    postToPage({ type: "liveit-pong" });
    return;
  }

  // Only the signed-in dashboard (/app) may drive the extension. The
  // public pages share this origin, so an injected script there must not
  // reach pair, focus or sync — origin trust alone would let any page on
  // the apex re-point the extension at another account. The presence ping
  // above stays available on every page.
  //
  // Unpair is the one protective command allowed from any path: it is fired
  // synchronously by the logout handler (before setUser(null) navigates the
  // SPA off /app), and the postMessage task races that navigation. Gating it
  // on the path would sometimes drop it, leaving the extension paired — and
  // still uploading this browser's history to the account the person just
  // signed out of. Releasing a pairing can only reduce access, so it is safe
  // to honour from anywhere the content script runs.
  const type = event.data?.type;
  if (!BRIDGE_COMMANDS.has(type)) return;
  const path = window.location.pathname;
  const appScoped = path === "/app" || path.startsWith("/app/");
  if (type !== "liveit-unpair" && !(loadedUnderApp && appScoped)) return;

  if (!(await isTrustedPage(type))) return;

  if (event.data?.type === "liveit-extension-status") {
    ext.runtime
      .sendMessage({ type: "liveit-extension-status" })
      .then((value) => {
        postToPage({ type: "liveit-extension-status-done", value: value || null });
      })
      .catch(() => {
        postToPage({ type: "liveit-extension-status-done", value: null });
      });
    return;
  }

  if (event.data?.type === "liveit-pair") {
    const payload = event.data.payload || {};
    ext.runtime
      .sendMessage({
        type: "liveit-pair",
        payload: {
          backendUrl: window.location.origin,
          token: payload.token,
          account: payload.account,
        },
      })
      .then((value) => {
        postToPage({ type: "liveit-pair-done", value: value || { ok: false } });
      })
      .catch(() => {
        postToPage({ type: "liveit-pair-done", value: { ok: false } });
      });
    return;
  }

  if (event.data?.type === "liveit-unpair") {
    ext.runtime
      .sendMessage({ type: "liveit-unpair" })
      .then((value) => {
        postToPage({ type: "liveit-unpair-done", value: value || null });
      })
      .catch(() => {
        postToPage({ type: "liveit-unpair-done", value: null });
      });
    return;
  }

  if (event.data?.type === "liveit-focus-now") {
    ext.runtime
      .sendMessage({ type: "liveit-focus-now" })
      .then((value) => {
        postToPage({ type: "liveit-focus-done", value: value || null });
      })
      .catch(() => {
        postToPage({ type: "liveit-focus-done", value: null });
      });
    return;
  }

  if (event.data?.type !== "liveit-sync-now") return;
  ext.runtime
    .sendMessage({ type: "liveit-sync" })
    .then((result) => {
      postToPage({
        type: "liveit-sync-done",
        ok: Boolean(result?.ok),
        reason: result?.reason || null,
        detail: result?.detail || null,
      });
    })
    .catch(() => {
      postToPage({
        type: "liveit-sync-done",
        ok: false,
        reason: "extension-unavailable",
      });
    });
});
