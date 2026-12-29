import { useCallback, useEffect, useRef, useState } from "react";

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

/** Public Firefox listing. Installing here is permanent and self-updating. */
export const FIREFOX_ADDON_URL =
  "https://addons.mozilla.org/firefox/addon/liveit/";

/** Public Chrome Web Store listing (the same Chromium build works in Edge). */
export const CHROME_STORE_URL =
  "https://chromewebstore.google.com/detail/liveit/obgbgljomgiecamdjhlopehjognoghad";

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
  // Cancels the probe currently in flight (its message listener + timeout).
  // Without this, a visibility-triggered re-check stacked a new probe while a
  // previous one was still pending, and an unmount mid-probe let its timer
  // call setStatus on an unmounted component.
  const cancelProbe = useRef<() => void>(() => {});

  const check = useCallback((showChecking = true) => {
    cancelProbe.current();
    if (markerPresent()) {
      setStatus("installed");
      return;
    }
    // A background re-check (tab regains focus) must not flash the skeleton
    // on a page that already knows the extension is not installed.
    if (showChecking) setStatus("checking");

    let settled = false;
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
    const finish = (next: ExtensionStatus) => {
      if (settled) return;
      settled = true;
      cleanup();
      setStatus(next);
    };
    const onMessage = (event: MessageEvent) => {
      if (!isSameOriginWindowMessage(event) || event.data?.type !== "liveit-pong") {
        return;
      }
      finish("installed");
    };
    cancelProbe.current = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };

    window.addEventListener("message", onMessage);
    timer = window.setTimeout(() => {
      finish(markerPresent() ? "installed" : "missing");
    }, PING_TIMEOUT_MS);
    postExtensionMessage({ type: "liveit-ping" });
  }, []);

  useEffect(() => {
    check();
    const onReady = () => {
      cancelProbe.current();
      setStatus("installed");
    };
    const onVisibility = () => {
      // The user may have installed/enabled the extension in another tab and
      // come back. Re-check silently so records appear without a page reload.
      if (document.visibilityState === "visible") check(false);
    };
    window.addEventListener("liveit-extension-ready", onReady);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelProbe.current();
      window.removeEventListener("liveit-extension-ready", onReady);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [check]);

  return { status, check };
}

/**
 * Ask the extension a question through the content-script bridge. Resolves
 * null when the extension is not installed or does not answer in time.
 */
export function isSameOriginWindowMessage(event: MessageEvent): boolean {
  if (event.source !== window) return false;
  const origin = window.location.origin;
  return !origin || origin === "null" || event.origin === origin;
}

export function postExtensionMessage(message: unknown): void {
  const targetOrigin =
    window.location.origin && window.location.origin !== "null"
      ? window.location.origin
      : "*";
  window.postMessage(message, targetOrigin);
}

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
      if (!isSameOriginWindowMessage(event) || event.data?.type !== responseType) {
        return;
      }
      finish((event.data.value ?? null) as T | null);
    };
    const timer = window.setTimeout(() => finish(null), timeout);
    window.addEventListener("message", onMessage);
    postExtensionMessage({ type, payload });
  });
}

function sameOrigin(value: unknown): boolean {
  if (typeof value !== "string" || !value) return false;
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

const pairing = new Map<string, Promise<"paired" | "missing" | "error">>();
const repairing = new Map<string, Promise<"paired" | "missing" | "error">>();
// Bumped whenever the session is cleared/unpaired, so an in-flight pairing
// task cannot re-pair the extension (or keep a minted token) after sign-out.
let pairingGeneration = 0;
const UNPAIR_TIMEOUT_MS = 1500;

// Failed pairing attempts back off for a minute. Without it every page
// load minted another device token while the extension was present but
// not accepting pairs, and Settings filled with tokens nothing used.
const PAIR_BACKOFF_KEY = "liveit.pair.backoff";
const PAIR_RETRY_MS = 60_000;

function pairRetryAt(account: string): number {
  try {
    const raw = window.localStorage.getItem(PAIR_BACKOFF_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed[account] === "number" ? parsed[account] : 0;
  } catch {
    return 0;
  }
}

function setPairRetryAt(account: string, at: number): void {
  try {
    const raw = window.localStorage.getItem(PAIR_BACKOFF_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (at === 0) delete parsed[account];
    else parsed[account] = at;
    window.localStorage.setItem(PAIR_BACKOFF_KEY, JSON.stringify(parsed));
  } catch {
    /* private mode */
  }
}

/**
 * Make sure this browser is paired with the signed-in account.
 *
 * The extension is detected first; only then is a one-time device token
 * created and handed to it through the content script. No copying required.
 * `force` is used when the stored token was revoked or bound elsewhere.
 */
export function ensureExtensionPaired(
  account: string | null,
  force = false,
): Promise<"paired" | "missing" | "error"> {
  if (!account) return Promise.resolve("error");

  // Coalesce calls before the first await. Shell, BrowserSetup and the Focus
  // page can all ask at once; without this they each create a device token.
  const pending = force ? repairing : pairing;
  const existing = pending.get(account);
  if (existing) return existing;

  // Clear the in-flight entry on every outcome, including the early returns
  // below. Clearing it only inside the pairing try/finally cached a "missing"
  // or "paired" result for the whole session, so an extension installed later
  // was never paired automatically.
  const generation = pairingGeneration;
  const task = (async (): Promise<"paired" | "missing" | "error"> => {
    const link = await getExtensionLink();
    if (generation !== pairingGeneration) return "error";
    if (!link) return "missing";
    if (
      !force &&
      link.tokenSet &&
      link.account === account &&
      sameOrigin(link.backendUrl)
    ) {
      setPairRetryAt(account, 0);
      return "paired";
    }
    if (!force && Date.now() < pairRetryAt(account)) return "error";
    let created: DeviceCreateResponse | null = null;
    let paired = false;
    try {
      created = await api<DeviceCreateResponse>("/devices", {
        method: "POST",
        body: JSON.stringify({ name: "Browser extension" }),
      });
      if (generation !== pairingGeneration) return "error";
      paired = await pairExtension(created.token, account);
      if (generation !== pairingGeneration) {
        // Sign-out/unpair happened while the extension was acknowledging this
        // token. Undo both sides so the signed-out account does not keep a
        // valid browser token paired in the extension.
        paired = false;
        postExtensionMessage({ type: "liveit-unpair" });
        return "error";
      }
      if (paired) {
        setPairRetryAt(account, 0);
        postExtensionMessage({ type: "liveit-sync-now" });
      }
    } catch {
      paired = false;
    } finally {
      if (created && !paired) {
        // The token was minted but never accepted (or sign-out cancelled the
        // pairing): revoke it so a failing extension cannot leave an unused
        // token behind on every load. If the pair actually landed and only
        // the reply was lost, the extension's own 401 handling re-pairs on
        // the next sync.
        void api(`/devices/${created.device.id}/revoke`, {
          method: "POST",
        }).catch(() => undefined);
        if (generation === pairingGeneration) {
          setPairRetryAt(account, Date.now() + PAIR_RETRY_MS);
        }
      }
    }
    return paired ? "paired" : "error";
  })();
  pending.set(account, task);
  void task.then(
    () => {
      if (pending.get(account) === task) pending.delete(account);
    },
    () => {
      if (pending.get(account) === task) pending.delete(account);
    },
  );
  return task;
}

/**
 * Ask the extension to refresh immediately after a sync request.
 *
 * The reload callback is held in a ref so this effect never re-subscribes to
 * the listener just because a parent re-rendered. Requests and reloads are
 * throttled so a page load, pairing and a manual click can never turn into a
 * sync/reload storm.
 */
export function useExtensionSync(reload: () => void) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    let lastRequest = 0;
    let lastReload = 0;

    const request = (force = false) => {
      const now = Date.now();
      if (!force && now - lastRequest < 500) return;
      lastRequest = now;
      postExtensionMessage({ type: "liveit-sync-now" });
    };

    const onMessage = (event: MessageEvent) => {
      if (!isSameOriginWindowMessage(event)) return;
      const type = event.data?.type;
      if (type !== "liveit-sync-done" && type !== "liveit-pair-done") return;
      const now = Date.now();
      if (now - lastReload < 500) return;
      lastReload = now;
      reloadRef.current();
    };

    const onVisibility = () => {
      // Returning from another site should refresh immediately instead of
      // waiting for the extension's next one-minute alarm.
      if (document.visibilityState === "visible") request(true);
    };
    // The extension was installed or enabled while this tab stayed open.
    const onReady = () => request(true);

    window.addEventListener("message", onMessage);
    window.addEventListener("liveit-extension-ready", onReady);
    document.addEventListener("visibilitychange", onVisibility);
    request();
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("liveit-extension-ready", onReady);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}

/** Tell the extension to re-read the focus lock and enforce it right now. */
export function refreshExtensionFocus() {
  postExtensionMessage({ type: "liveit-focus-now" });
}

/**
 * Stop the extension from syncing when the user signs out. Cancels any
 * in-flight pairing and resolves once the bridge acknowledges the unpair (or
 * after a short timeout), so a reload/navigation does not drop the message.
 */
export function unpairExtension(): Promise<void> {
  pairingGeneration += 1;
  pairing.clear();
  repairing.clear();
  if (markerPresent() === false) {
    postExtensionMessage({ type: "liveit-unpair" });
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve();
    };
    const onMessage = (event: MessageEvent) => {
      if (!isSameOriginWindowMessage(event)) return;
      if (event.data?.type !== "liveit-unpair-done") return;
      finish();
    };
    const timer = window.setTimeout(finish, UNPAIR_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    postExtensionMessage({ type: "liveit-unpair" });
  });
}
