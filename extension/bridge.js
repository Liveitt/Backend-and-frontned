// `browser` in Firefox, `chrome` in Chrome/Edge.
const ext = typeof browser !== "undefined" ? browser : chrome;

// The Liveit dashboard asks for a fresh sync when it loads or refreshes.
// The page can't call the extension directly, so this content script bridges
// the request and reports back when the sync finishes.
window.addEventListener("message", (event) => {
  if (event.source !== window || event.data?.type !== "liveit-sync-now") return;
  ext.runtime.sendMessage({ type: "liveit-sync" }).then((result) => {
    window.postMessage(
      { type: "liveit-sync-done", ok: Boolean(result?.ok), reason: result?.reason || null },
      "*",
    );
  }).catch(() => {
    window.postMessage(
      { type: "liveit-sync-done", ok: false, reason: "extension-unavailable" },
      "*",
    );
  });
});
