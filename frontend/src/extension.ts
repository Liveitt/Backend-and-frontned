import { useCallback, useEffect, useState } from "react";

export type ExtensionStatus = "checking" | "installed" | "missing";

/** Remember that this browser chose to continue without the extension. */
export const EXTENSION_SKIP_KEY = "liveit.extension.skip";

/** Set by extension/bridge.js at document_start on every Liveit page. */
const MARKER = "liveitExtension";
const PING_TIMEOUT_MS = 900;

function markerPresent(): boolean {
  try {
    return document.documentElement.dataset[MARKER] === "1";
  } catch {
    return false;
  }
}

/**
 * Detect the Liveit browser extension from the page.
 *
 * The content script marks the document element and answers a ping, so this
 * works without asking for any extra permission. A copied or modified client
 * that does not answer is treated as “not installed”.
 */
export function useExtensionStatus() {
  const [status, setStatus] = useState<ExtensionStatus>(() =>
    markerPresent() ? "installed" : "checking",
  );

  const check = useCallback(() => {
    if (markerPresent()) {
      setStatus("installed");
      return;
    }
    setStatus("checking");

    let settled = false;
    let timer = 0;
    const finish = (next: ExtensionStatus) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      setStatus(next);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.data?.type !== "liveit-pong") return;
      finish("installed");
    };

    window.addEventListener("message", onMessage);
    timer = window.setTimeout(() => {
      finish(markerPresent() ? "installed" : "missing");
    }, PING_TIMEOUT_MS);
    window.postMessage({ type: "liveit-ping" }, "*");
  }, []);

  useEffect(() => {
    check();
    const onReady = () => setStatus("installed");
    window.addEventListener("liveit-extension-ready", onReady);
    return () => window.removeEventListener("liveit-extension-ready", onReady);
  }, [check]);

  return { status, check };
}
