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

  if (event.data?.type !== "liveit-sync-now") return;
  ext.runtime
    .sendMessage({ type: "liveit-sync" })
    .then((result) => {
      window.postMessage(
        {
          type: "liveit-sync-done",
          ok: Boolean(result?.ok),
          reason: result?.reason || null,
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
