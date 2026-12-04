import { useCallback, useEffect, useState } from "react";

import { api } from "./api";
import type { DeviceCreateResponse } from "./types";

export type ExtensionStatus = "checking" | "installed" | "missing";

export interface ExtensionLink {
  tokenSet: boolean;
  account: string;
  backendUrl: string;
  version?: string;
}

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

/**
 * Ask the extension a question through the content-script bridge. Resolves
 * null when the extension is not installed or does not answer in time.
 */
function askExtension<T>(
  type: string,
  responseType: string,
  payload?: unknown,
  timeout = 1800,
): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.data?.type !== responseType) return;
      finish((event.data.value ?? null) as T | null);
    };
    const timer = window.setTimeout(() => finish(null), timeout);
    window.addEventListener("message", onMessage);
    window.postMessage({ type, payload }, "*");
  });
}

function sameOrigin(value: string): boolean {
  return value.replace(/\/+$/, "") === window.location.origin;
}

export async function getExtensionLink(): Promise<ExtensionLink | null> {
  return askExtension<ExtensionLink>(
    "liveit-extension-status",
    "liveit-extension-status-done",
  );
}

async function pairExtension(
  token: string,
  account: string,
): Promise<boolean> {
  const result = await askExtension<{ ok?: boolean }>(
    "liveit-pair",
    "liveit-pair-done",
    { token, account },
    8000,
  );
  return Boolean(result?.ok);
}

const pairing = new Map<string, Promise<"paired" | "error">>();

/**
 * Make sure this browser is paired with the signed-in account.
 *
 * The extension is detected first; only then is a one-time device token
 * created and handed to it through the content script. No copying required.
 */
export async function ensureExtensionPaired(
  account: string | null,
): Promise<"paired" | "missing" | "error"> {
  const link = await getExtensionLink();
  if (!link) return "missing";
  if (
    link.tokenSet &&
    account &&
    link.account === account &&
    sameOrigin(link.backendUrl)
  ) {
    return "paired";
  }
  if (!account) return "error";

  const existing = pairing.get(account);
  if (existing) return existing;

  const task = (async (): Promise<"paired" | "error"> => {
    try {
      const created = await api<DeviceCreateResponse>("/devices", {
        method: "POST",
        body: JSON.stringify({ name: "Browser extension" }),
      });
      if (await pairExtension(created.token, account)) {
        window.postMessage({ type: "liveit-sync-now" }, "*");
        return "paired";
      }
      return "error";
    } catch {
      return "error";
    } finally {
      pairing.delete(account);
    }
  })();
  pairing.set(account, task);
  return task;
}

/** Ask the extension to refresh immediately after a sync request. */
export function useExtensionSync(reload: () => void) {
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (
        event.data?.type === "liveit-sync-done" ||
        event.data?.type === "liveit-pair-done"
      ) {
        reload();
      }
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ type: "liveit-sync-now" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [reload]);
}

/** Tell the extension to re-read the focus lock and enforce it right now. */
export function refreshExtensionFocus() {
  window.postMessage({ type: "liveit-focus-now" }, "*");
}

/** Stop the extension from syncing when the user signs out. */
export function unpairExtension() {
  window.postMessage({ type: "liveit-unpair" }, "*");
}
