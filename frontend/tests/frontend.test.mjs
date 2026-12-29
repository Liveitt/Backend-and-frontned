#!/usr/bin/env node
/**
 * Focused frontend unit tests that run without a browser or a test framework.
 * Vite loads the real TypeScript modules; browser globals are mocked minimally.
 *
 * Run from frontend/:  npm test
 */

import assert from "node:assert/strict";
import { createServer } from "vite";

const storage = new Map();
const events = [];
globalThis.window = {
  localStorage: {
    getItem(key) {
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      storage.set(key, String(value));
    },
    removeItem(key) {
      storage.delete(key);
    },
  },
  addEventListener(type) {
    events.push(type);
  },
  removeEventListener() {},
  dispatchEvent() {
    return true;
  },
  setTimeout,
  clearTimeout,
};
globalThis.document = {
  documentElement: { dataset: {} },
  visibilityState: "visible",
  addEventListener() {},
  removeEventListener() {},
};

const server = await createServer({
  appType: "custom",
  logLevel: "error",
  server: { middlewareMode: true },
});

try {
  const api = await server.ssrLoadModule("/src/api.ts");
  const focus = await server.ssrLoadModule("/src/focusSession.ts");
  const utils = await server.ssrLoadModule("/src/utils.ts");
  const originalFetch = globalThis.fetch;

  // 1. Retry classification: only transient failures are retryable.
  const { ApiError } = api;
  assert.equal(focus.isRetryableFocusError(new ApiError(0, "offline")), true);
  assert.equal(focus.isRetryableFocusError(new ApiError(408, "timeout")), true);
  assert.equal(focus.isRetryableFocusError(new ApiError(429, "limit")), true);
  assert.equal(focus.isRetryableFocusError(new ApiError(500, "server")), true);
  assert.equal(focus.isRetryableFocusError(new ApiError(400, "bad")), false);
  assert.equal(focus.isRetryableFocusError(new ApiError(422, "invalid")), false);

  // 2. A completed block survives repeated offline retries without spending
  //    its attempt budget, then logs once the network returns.
  const pending = {
    ownerId: "user-1",
    endAt: Date.now() - 60_000,
    minutes: 25,
    label: "Pomodoro",
    completed: true,
  };
  focus.rememberPendingFocus(pending);
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await focus.flushPendingFocus();
  }
  let stored = focus.readPendingFocus();
  assert.ok(stored, "transient failures keep the completed block queued");
  assert.equal(stored.ownerId, "user-1");
  assert.equal(stored.attempts, 0, "offline retries do not consume attempts");

  globalThis.fetch = async () => ({
    ok: false,
    status: 422,
    statusText: "Unprocessable Entity",
    async json() {
      return { detail: "rejected" };
    },
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await focus.flushPendingFocus();
  }
  assert.equal(
    focus.readPendingFocus(),
    null,
    "permanently rejected blocks stop after the attempt budget",
  );

  // Successful retry logs and clears the pending block.
  focus.rememberPendingFocus({ ...pending, attempts: 0 });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 201,
      statusText: "Created",
      async json() {
        return { id: "focus-1" };
      },
    };
  };
  await focus.flushPendingFocus();
  assert.equal(focus.readPendingFocus(), null);
  assert.equal(calls.length, 1);
  assert.ok(String(calls[0].url).endsWith("/api/focus-sessions"));

  // 3. Expired locks no longer rubber-stamp a stale completed block.
  const now = 1_000_000;
  assert.equal(
    focus.focusLockMatchesPending(
      { ownerId: "u", endAt: now + 60_000, minutes: 1, label: "Pomodoro" },
      {
        ends_at_epoch_ms: now + 60_000,
        remaining_seconds: 60,
        label: "Pomodoro",
      },
      now,
    ),
    true,
    "active matching lock is accepted",
  );
  assert.equal(
    focus.focusLockMatchesPending(
      { ownerId: "u", endAt: now, minutes: 1, label: "Pomodoro" },
      {
        ends_at_epoch_ms: now - 600_000,
        remaining_seconds: 0,
        label: "Pomodoro",
      },
      now,
    ),
    false,
    "stale expired lock with a different deadline is rejected",
  );
  assert.equal(
    focus.focusLockMatchesPending(
      { ownerId: "u", endAt: now + 300_000, minutes: 5, label: "Pomodoro" },
      {
        ends_at_epoch_ms: now + 30_000,
        remaining_seconds: 30,
        label: "Pomodoro",
      },
      now,
    ),
    false,
    "active lock with mismatched remaining time is rejected",
  );

  // 4. Owner-scoped pending/paused records are preserved and malformed values
  //    are discarded.
  focus.rememberPendingFocus({ ...pending, ownerId: "user-2" });
  assert.equal(focus.readPendingFocus()?.ownerId, "user-2");
  storage.set(
    "liveit.focus.pending",
    JSON.stringify({ ...pending, ownerId: 123 }),
  );
  assert.equal(
    focus.readPendingFocus(),
    null,
    "non-string ownerId is treated as malformed",
  );
  storage.set(
    "liveit.focus.pending",
    JSON.stringify({ ...pending, endAt: "not-a-number" }),
  );
  assert.equal(focus.readPendingFocus(), null);

  focus.rememberPausedFocus({
    ownerId: "user-1",
    techniqueId: "pomodoro",
    phase: "focus",
    secondsLeft: 90,
    startedAt: now - 10_000,
  });
  assert.equal(focus.readPausedFocus()?.ownerId, "user-1");
  assert.equal(focus.readPausedFocus()?.secondsLeft, 90);

  // 5. Local-day helpers use the browser's local calendar, not UTC.
  assert.equal(utils.localTodayIso(new Date(2026, 11, 29, 23, 59)), "2026-12-29");
  assert.equal(
    utils.localDateTimeIso(new Date(2026, 11, 29, 23, 59, 5)),
    "2026-12-29T23:59:05",
  );

  // 6. Concurrent GETs for the same path share one network request, while a
  //    later request after completion still fetches fresh data.
  {
    let fetches = 0;
    let release;
    globalThis.fetch = async () => {
      fetches += 1;
      await new Promise((resolve) => {
        release = resolve;
      });
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        async json() {
          return { ok: true };
        },
      };
    };
    const first = api.api("/profile");
    const second = api.api("/profile");
    assert.strictEqual(fetches, 1, "concurrent identical GETs share one fetch");
    assert.strictEqual(first, second, "callers receive the same in-flight promise");
    release();
    await Promise.all([first, second]);
    globalThis.fetch = async () => {
      fetches += 1;
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        async json() {
          return { ok: true };
        },
      };
    };
    await api.api("/profile");
    assert.strictEqual(fetches, 2, "a later GET after completion fetches again");
  }

  globalThis.fetch = originalFetch;
  console.log("frontend tests passed");
} finally {
  await server.close();
}
