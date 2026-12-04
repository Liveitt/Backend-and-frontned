// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

// Tell the dashboard that the real extension is running here. The page uses
// this to gate focus mode and to prioritise the download on first visit.
document.documentElement.dataset.liveitExtension = "1";
window.dispatchEvent(new Event("liveit-extension-ready"));

// The Liveit dashboard asks for a fresh sync when it loads or refreshes.
// The page can't call the extension directly, so this content script bridges
// the request and reports back when the sync finishes.
window.addEventListener("message", (event) => {
  if (event.source !== window) return;

  if (event.data?.type === "liveit-ping") {
    window.postMessage({ type: "liveit-pong" }, "*");
    return;
  }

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
