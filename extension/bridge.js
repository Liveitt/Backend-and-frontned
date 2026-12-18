// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

// Tell the dashboard that the real extension is running here. The page uses
// this to gate focus mode and to prioritise the download on first visit.
document.documentElement.dataset.liveitExtension = "1";
window.dispatchEvent(new Event("liveit-extension-ready"));

const HOSTED_HOSTS = new Set(["liveit.site", "liveit.fastapicloud.dev"]);
let configuredOrigin = null;

/**
 * Only the real Liveit dashboard may drive the extension.
 *
 * The content script also runs on the shared `*.fastapicloud.dev` host and
 * on `*.liveit.site`; another tenant on either could otherwise post
 * `liveit-pair` and re-point the extension's backend (or read the account
 * status). Only the exact hosted app, localhost and the configured backend
 * origin are trusted; a custom self-hosted dashboard can pair once from the
 * extension Settings.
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

async function isTrustedPage() {
  const host = window.location.hostname.toLowerCase();
  if (HOSTED_HOSTS.has(host)) return true;
  if (host.endsWith(".fastapicloud.dev") || host.endsWith(".liveit.site")) {
    return false;
  }
  if (configuredOrigin === null) {
    try {
      const value = await ext.runtime.sendMessage({
        type: "liveit-get-settings",
      });
      configuredOrigin = value?.backendUrl
        ? new URL(value.backendUrl).origin
        : "";
    } catch {
      configuredOrigin = "";
    }
  }
  if (!configuredOrigin) return false;
  let page;
  try {
    page = new URL(window.location.origin);
  } catch {
    return false;
  }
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

// The Liveit dashboard asks for a fresh sync when it loads or refreshes.
// The page can't call the extension directly, so this content script bridges
// the request and reports back when the sync finishes.
window.addEventListener("message", async (event) => {
  if (event.source !== window) return;

  if (event.data?.type === "liveit-ping") {
    window.postMessage({ type: "liveit-pong" }, "*");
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
  const path = window.location.pathname;
  const appScoped = path === "/app" || path.startsWith("/app/");
  if (!appScoped && type !== "liveit-unpair") return;

  if (!(await isTrustedPage())) return;

  if (event.data?.type === "liveit-extension-status") {
    ext.runtime
      .sendMessage({ type: "liveit-extension-status" })
      .then((value) => {
        window.postMessage(
          { type: "liveit-extension-status-done", value: value || null },
          "*",
        );
      })
      .catch(() => {
        window.postMessage(
          { type: "liveit-extension-status-done", value: null },
          "*",
        );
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
        window.postMessage(
          { type: "liveit-pair-done", value: value || { ok: false } },
          "*",
        );
      })
      .catch(() => {
        window.postMessage(
          { type: "liveit-pair-done", value: { ok: false } },
          "*",
        );
      });
    return;
  }

  if (event.data?.type === "liveit-unpair") {
    ext.runtime
      .sendMessage({ type: "liveit-unpair" })
      .then((value) => {
        window.postMessage(
          { type: "liveit-unpair-done", value: value || null },
          "*",
        );
      })
      .catch(() => {
        window.postMessage(
          { type: "liveit-unpair-done", value: null },
          "*",
        );
      });
    return;
  }

  if (event.data?.type === "liveit-focus-now") {
    ext.runtime
      .sendMessage({ type: "liveit-focus-now" })
      .then((value) => {
        window.postMessage(
          { type: "liveit-focus-done", value: value || null },
          "*",
        );
      })
      .catch(() => {
        window.postMessage({ type: "liveit-focus-done", value: null }, "*");
      });
    return;
  }

  if (event.data?.type !== "liveit-sync-now") return;
  ext.runtime
    .sendMessage({ type: "liveit-sync" })
    .then((result) => {
      window.postMessage(
        {
          type: "liveit-sync-done",
          ok: Boolean(result?.ok),
          reason: result?.reason || null,
          detail: result?.detail || null,
        },
        "*",
      );
    })
    .catch(() => {
      window.postMessage(
        { type: "liveit-sync-done", ok: false, reason: "extension-unavailable" },
        "*",
      );
    });
});
