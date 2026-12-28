#!/usr/bin/env node
/**
 * Proves blocked.js validates release URLs strictly, formats IPv6 loopback
 * hosts cleanly, sends force:true on "Check again", and never leaves the
 * "Check again" button stuck disabled when no release URL is present.
 *
 * Run from extension/:  node tests/blocked.test.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "blocked.js"),
  "utf8",
);

const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeElement(id) {
  const listeners = {};
  return {
    id,
    textContent: "",
    href: "",
    disabled: false,
    className: "",
    children: [],
    replaceChildren() {
      this.children = [];
    },
    appendChild(child) {
      this.children.push(child);
    },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    async click() {
      if (listeners.click) await listeners.click();
    },
  };
}

function loadBlocked(search, focusReply, options = {}) {
  const elements = new Map();
  for (const id of [
    "domain",
    "domainNote",
    "label",
    "countdown",
    "allowed",
    "allowedCount",
    "dashboard",
    "check",
  ]) {
    elements.set(id, makeElement(id));
  }

  const sent = [];
  const replaced = [];
  const storedFocus = options.cachedFocus || null;
  const win = {
    location: {
      search,
      replace(url) {
        replaced.push(url);
      },
    },
    setInterval() {
      return 1;
    },
  };
  const doc = {
    title: "",
    visibilityState: "visible",
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement(tag) {
      return makeElement(tag);
    },
  };
  const ext = {
    runtime: {
      async sendMessage(message) {
        sent.push(message);
        return typeof focusReply === "function" ? focusReply(message) : focusReply;
      },
    },
    storage: {
      local: {
        async get(key) {
          return storedFocus ? { [key]: storedFocus } : {};
        },
      },
      onChanged: {
        addListener() {},
      },
    },
  };

  const sandbox = {
    window: win,
    document: doc,
    browser: ext,
    URL,
    URLSearchParams,
    Date,
    Number,
    String,
    Array,
    Math,
    Promise,
    Set,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "blocked.js" });
  return { elements, sent, replaced };
}

(async () => {
  // 1. Malformed/non-origin return param falls back cleanly to blockedDomain,
  //    and bare IPv6 loopback "::1" is bracketed to a valid http://[::1] URL.
  let page = loadBlocked("?domain=::1&return=https:javascript:alert(1)", {
    active: false,
    allowedDomains: [],
    backendUrl: "https://liveit.site",
  });
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["http://[::1]"],
    "malformed return falls back to properly bracketed IPv6 loopback URL",
  );

  // 2. Valid return origin is preserved as origin only (no path/query leak).
  page = loadBlocked("?domain=example.com&return=https://example.com:8443/secret", {
    active: false,
    allowedDomains: [],
    backendUrl: "https://liveit.site",
  });
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://example.com:8443"],
    "releaseUrl normalizes return to its http(s) origin",
  );

  // 3. Clicking "Check again" sends force:true, and even if opened without
  //    domain/return when focus is inactive, the button is not stuck disabled.
  page = loadBlocked("", {
    active: false,
    allowedDomains: [],
    backendUrl: "https://liveit.site",
  });
  await flush();
  await flush();
  page.sent.length = 0;
  await page.elements.get("check").click();
  assert.strictEqual(
    page.sent[0]?.force,
    true,
    "Check again requests a forced refresh",
  );
  assert.strictEqual(
    page.elements.get("check").disabled,
    false,
    "Check again button is re-enabled when no redirect target exists",
  );
  assert.strictEqual(page.elements.get("check").textContent, "Check again");

  // 4. Non-http(s) backendUrl falls back to https://liveit.site/app/focus and
  //    malformed allowedDomains entries are skipped instead of creating broken links.
  page = loadBlocked("?domain=distraction.example", {
    active: true,
    allowedDomains: ["github.com", "javascript:alert(1)", "user@evil.test"],
    backendUrl: "javascript:alert(1)",
  });
  await flush();
  await flush();
  assert.strictEqual(
    page.elements.get("dashboard").href,
    "https://liveit.site/app/focus",
    "non-http(s) backendUrl falls back to hosted dashboard origin",
  );
  assert.strictEqual(
    page.elements.get("allowed").children.length,
    1,
    "malformed allowedDomains entries are skipped",
  );
  assert.strictEqual(
    page.elements.get("allowed").children[0].children[0].href,
    "https://github.com",
    "valid allowed domain produces a clean https origin link",
  );

  // 5. First paint is a neutral loading state, not a false "0 sites" claim,
  //    and settles once the lock reply arrives.
  let releaseFocus;
  page = loadBlocked(
    "?domain=example.com",
    () =>
      new Promise((resolve) => {
        releaseFocus = resolve;
      }),
  );
  assert.strictEqual(
    page.elements.get("allowedCount").textContent,
    "Loading…",
    "count starts as loading instead of claiming zero sites",
  );
  assert.strictEqual(
    page.elements.get("allowed").children[0].textContent,
    "Loading exemptions…",
    "allowed list starts with a loading placeholder",
  );
  await flush();
  releaseFocus({
    active: true,
    label: "Focus",
    allowedDomains: [],
    backendUrl: "https://liveit.site",
  });
  await flush();
  await flush();
  assert.strictEqual(
    page.elements.get("allowedCount").textContent,
    "0 sites",
    "loading state resolves to the real count after the refresh",
  );

  // 6. The cached focus lock paints immediately without waiting on a hanging
  //    service-worker reply, so every blocked tab shows the same exemptions.
  const endsAt = Date.now() + 90_000;
  const cachedFocus = {
    active: true,
    label: "Pomodoro",
    endsAtEpochMs: endsAt,
    allowedDomains: ["github.com"],
    backendUrl: "https://liveit.site",
    fetchedAt: Date.now(),
  };
  page = loadBlocked(
    "?domain=distraction.example",
    () =>
      new Promise((resolve) => {
        releaseFocus = resolve;
      }),
    { cachedFocus },
  );
  await flush();
  await flush();
  assert.strictEqual(
    page.elements.get("allowedCount").textContent,
    "1 site",
    "cached lock renders its exemption count before the network reply",
  );
  assert.strictEqual(
    page.elements.get("allowed").children[0].children[0].href,
    "https://github.com",
    "cached lock renders its exemption link immediately",
  );
  assert.strictEqual(
    page.elements.get("domainNote").textContent,
    "distraction.example",
    "blocked hostname renders in the note",
  );
  releaseFocus(cachedFocus);
  await flush();
  await flush();

  // 7. A failed service-worker reply is shown honestly instead of looking
  //    like the user has no exemptions.
  page = loadBlocked("?domain=example.com", () => {
    throw new Error("offline");
  });
  await flush();
  await flush();
  assert.strictEqual(
    page.elements.get("allowedCount").textContent,
    "Unavailable",
    "failed exemption lookup is labelled unavailable",
  );
  assert.strictEqual(
    page.elements.get("allowed").children[0].textContent,
    "Exemptions unavailable right now",
    "failed lookup does not masquerade as an empty allowlist",
  );

  // 8. Releasing a blocked tab returns the exact page URL stored by the
  //    background (e.g. the same YouTube video) instead of only the origin.
  page = loadBlocked(
    "?domain=youtube.com&return=https%3A%2F%2Fyoutube.com",
    (message) => {
      if (message.type === "liveit-focus-resume") {
        return { url: "https://www.youtube.com/watch?v=abc123&t=42s" };
      }
      return {
        active: false,
        label: "Focus",
        allowedDomains: [],
        backendUrl: "https://liveit.site",
      };
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://www.youtube.com/watch?v=abc123&t=42s"],
    "blocked page resumes the exact original page URL",
  );

  // 9. A malformed resume URL is rejected and falls back to the origin.
  page = loadBlocked(
    "?domain=example.com&return=https%3A%2F%2Fexample.com",
    (message) => {
      if (message.type === "liveit-focus-resume") {
        return { url: "javascript:alert(1)" };
      }
      return {
        active: false,
        label: "Focus",
        allowedDomains: [],
        backendUrl: "https://liveit.site",
      };
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://example.com"],
    "non-http(s) resume target falls back to the blocked origin",
  );

  // 10. A resume URL with embedded credentials or for a different host is
  //     rejected and falls back to the blocked origin.
  page = loadBlocked(
    "?domain=youtube.com&return=https%3A%2F%2Fyoutube.com",
    (message) => {
      if (message.type === "liveit-focus-resume") {
        return { url: "https://user:secret@www.youtube.com/watch?v=1" };
      }
      return {
        active: false,
        label: "Focus",
        allowedDomains: [],
        backendUrl: "https://liveit.site",
      };
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://youtube.com"],
    "resume target with credentials falls back to the blocked origin",
  );

  page = loadBlocked(
    "?domain=youtube.com&return=https%3A%2F%2Fyoutube.com",
    (message) => {
      if (message.type === "liveit-focus-resume") {
        return { url: "https://evil.example/phish" };
      }
      return {
        active: false,
        label: "Focus",
        allowedDomains: [],
        backendUrl: "https://liveit.site",
      };
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://youtube.com"],
    "cross-host resume target is rejected and falls back to the blocked origin",
  );

  // 11. Wildcard (*.host) and IPv6 allowlist entries match cleanly in blocked.js,
  //     malformed path entries (*.host/path) still fail closed, and wildcard
  //     exemptions render a valid https origin link.
  page = loadBlocked(
    "?domain=gist.github.com&return=https%3A%2F%2Fgist.github.com",
    {
      active: true,
      allowedDomains: ["*.github.com"],
      backendUrl: "https://liveit.site",
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["https://gist.github.com"],
    "*.github.com allowlist entry releases subdomain blocked tab",
  );

  page = loadBlocked(
    "?domain=%5B%3A%3A1%5D&return=http%3A%2F%2F%5B%3A%3A1%5D%3A8180",
    {
      active: true,
      allowedDomains: ["[::1]:8180"],
      backendUrl: "https://liveit.site",
    },
  );
  await flush();
  await flush();
  assert.deepStrictEqual(
    page.replaced,
    ["http://[::1]:8180"],
    "bracketed IPv6 allowlist entry releases IPv6 blocked tab",
  );

  page = loadBlocked("?domain=distraction.example", {
    active: true,
    allowedDomains: ["*.github.com", "*.github.com/evil"],
    backendUrl: "https://liveit.site",
  });
  await flush();
  await flush();
  assert.strictEqual(
    page.elements.get("allowed").children.length,
    1,
    "wildcard path entry is skipped while bare wildcard host renders a link",
  );
  assert.strictEqual(
    page.elements.get("allowed").children[0].children[0].href,
    "https://github.com",
    "wildcard allowlist link strips *. to a clean https origin",
  );

  console.log("blocked tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
