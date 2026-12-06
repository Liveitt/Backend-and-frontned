// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

// Tell the dashboard that the real extension is running here. The page uses
// this to gate focus mode and to prioritise the download on first visit.
document.documentElement.dataset.liveitExtension = "1";
window.dispatchEvent(new Event("liveit-extension-ready"));

const HOSTED_HOST = "liveit.fastapicloud.dev";
let configuredOrigin = null;

/**
 * Only the real Liveit dashboard may drive the extension.
 *
 * The content script runs on every `*.fastapicloud.dev` page, and any other
 * tenant on that shared host could otherwise post `liveit-pair` and re-point
 * the extension's backend (or read the account status). The hosted app,
 * localhost and the configured backend origin are trusted; a custom
 * self-hosted dashboard can pair once from the extension Settings.
 */
async function isTrustedPage() {
  const host = window.location.hostname.toLowerCase();
  if (host.endsWith(".fastapicloud.dev") && host !== HOSTED_HOST) return false;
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
  return (
    window.location.origin === configuredOrigin ||
    host === HOSTED_HOST ||
    host === "localhost" ||
    host === "127.0.0.1"
  );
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
