import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { lockBodyScroll, unlockBodyScroll } from "../scrollLock";
import { useFocusTrap } from "../hooks";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CornerDownLeft,
  Download,
  Globe2,
  House,
  ListChecks,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { api, downloadExport } from "../api";
import { AppIcon } from "./AppIcon";
import type { AppsOverview, BrowserReport } from "../types";
import { formatMinutes } from "../utils";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: ReactNode;
  group: string;
  path?: string;
  run?: () => void;
}

interface RecentPage {
  label: string;
  path: string;
}

const RECENT_KEY = "liveit.recent-pages";

const PAGES: { label: string; path: string; icon: ReactNode; keywords: string }[] = [
  {
    label: "Home",
    path: "/app",
    icon: <House size={15} />,
    keywords: "overview dashboard today plan",
  },
  {
    label: "Activity",
    path: "/app/activity",
    icon: <Activity size={15} />,
    keywords: "apps phone usage screen",
  },
  {
    label: "Focus",
    path: "/app/focus",
    icon: <Target size={15} />,
    keywords: "timer pomodoro deep work lock",
  },
  {
    label: "Insights",
    path: "/app/insights",
    icon: <Sparkles size={15} />,
    keywords: "week compare trends changes",
  },
  {
    label: "Today",
    path: "/app/day",
    icon: <CalendarDays size={15} />,
    keywords: "today usage now live",
  },
  {
    label: "Browser",
    path: "/app/browser",
    icon: <Globe2 size={15} />,
    keywords: "sites laptop domains",
  },
  {
    label: "Setup",
    path: "/app/setup",
    icon: <ShieldCheck size={15} />,
    keywords: "install permission extension",
  },
  {
    label: "Settings",
    path: "/app/settings",
    icon: <Settings2 size={15} />,
    keywords: "profile goals budget exemptions export",
  },
];

function loadRecent(): RecentPage[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as RecentPage[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (item) =>
            item &&
            typeof item.label === "string" &&
            typeof item.path === "string" &&
            item.path.startsWith("/app"),
        )
      : [];
  } catch {
    return [];
  }
}

function remember(page: RecentPage) {
  try {
    const next = [page, ...loadRecent().filter((item) => item.path !== page.path)].slice(
      0,
      5,
    );
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

function matches(label: string, keywords: string, query: string): boolean {
  const haystack = `${label} ${keywords}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

export function CommandPalette() {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [apps, setApps] = useState<AppsOverview | null>(null);
  const [browser, setBrowser] = useState<BrowserReport | null>(null);
  const [recent, setRecent] = useState<RecentPage[]>(loadRecent);
  const [loadingExtras, setLoadingExtras] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const extrasLoaded = useRef(false);
  const backdropRef = useRef<HTMLDivElement>(null);
  const commandRef = useRef<HTMLDivElement>(null);
  const hashScrollTimer = useRef<number | null>(null);
  useFocusTrap(commandRef, open);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // A day report or feedback dialog is already open; opening the
        // palette behind it would hide the input and stack focus traps.
        // Exclude our own backdrop so Cmd/Ctrl+K can still toggle closed.
        if (document.querySelector("[data-modal-open]:not(.command-backdrop)")) {
          return;
        }
        setOpen((value) => !value);
      }
    };
    const onCommand = () => {
      if (document.querySelector("[data-modal-open]")) return;
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("liveit:command", onCommand);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("liveit:command", onCommand);
    };
  }, []);

  useEffect(
    () => () => {
      if (hashScrollTimer.current !== null) {
        window.clearTimeout(hashScrollTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    const page = PAGES.find((item) => item.path === location.pathname);
    if (!page) return;
    remember({ label: page.label, path: page.path });
    // Keep the rendered recent list in sync with storage; reading it only
    // inside the memo below left it stale until the query changed.
    setRecent(loadRecent());
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const focusBefore = document.activeElement as HTMLElement | null;
    lockBodyScroll();
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const modals = document.querySelectorAll("[data-modal-open]");
      if (modals.length > 0 && modals[modals.length - 1] !== backdropRef.current) {
        return;
      }
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onEscape);
      unlockBodyScroll();
      focusBefore?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open || extrasLoaded.current) return;
    extrasLoaded.current = true;
    setLoadingExtras(true);
    Promise.allSettled([
      api<AppsOverview>("/apps?days=90"),
      api<BrowserReport>("/browser?days=90&light=1"),
    ])
      .then(([appsResult, browserResult]) => {
        if (appsResult.status === "fulfilled") setApps(appsResult.value);
        if (browserResult.status === "fulfilled") setBrowser(browserResult.value);
        // allSettled never rejects: without this, one failed request
        // would leave app/site search dead ("No matches") until a full
        // page reload. Let the next open try again instead.
        if (
          appsResult.status === "rejected" ||
          browserResult.status === "rejected"
        ) {
          extrasLoaded.current = false;
        }
      })
      .finally(() => setLoadingExtras(false));
  }, [open]);

  const go = (path: string) => {
    const [pathname, hash] = path.split("#");
    const known = PAGES.find((page) => page.path === pathname);
    if (known) {
      remember({ label: known.label, path: known.path });
      setRecent(loadRecent());
    }
    navigate(path);
    setOpen(false);
    if (hash) {
      if (hashScrollTimer.current !== null) {
        window.clearTimeout(hashScrollTimer.current);
      }
      hashScrollTimer.current = window.setTimeout(() => {
        hashScrollTimer.current = null;
        document.getElementById(hash)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 160);
    }
  };

  const groups = useMemo(() => {
    const q = query.trim();
    const result: { label: string; items: PaletteItem[] }[] = [];

    const pageItems: PaletteItem[] = PAGES.filter((page) =>
      matches(page.label, page.keywords, q),
    ).map((page) => ({
      id: `page-${page.path}`,
      label: page.label,
      hint: page.path,
      icon: page.icon,
      group: "Pages",
      path: page.path,
    }));

    const actionItems: PaletteItem[] = [
      {
        id: "action-plan",
        label: "Write today's plan",
        hint: "Intention and goals",
        keywords: "goal intention todo task add",
        icon: <ListChecks size={15} />,
        group: "Actions",
        path: "/app#today-plan",
      },
      {
        id: "action-focus",
        label: "Start a focus block",
        hint: "Open the timer",
        keywords: "pomodoro deep work sprint timer start",
        icon: <Target size={15} />,
        group: "Actions",
        path: "/app/focus",
      },
      {
        id: "action-export",
        label: "Export my data",
        hint: "Download JSON",
        keywords: "download backup export json data",
        icon: <Download size={15} />,
        group: "Actions",
        run: () => {
          void downloadExport(365).catch(() => undefined);
        },
      },
    ].filter((item) => matches(item.label, item.keywords ?? "", q));

    const appItems: PaletteItem[] = (apps?.range ?? [])
      .filter((app) => matches(app.app_name, app.package, q))
      .slice(0, q ? 8 : 5)
      .map((app) => ({
        id: `app-${app.package}`,
        label: app.app_name,
        hint: `${app.category} · ${formatMinutes(app.minutes)} in 90 days`,
        keywords: app.package,
        icon: <AppIcon pkg={app.package} size={22} />,
        group: "Apps",
        path: `/app/activity/${encodeURIComponent(app.package)}?days=90`,
      }));

    const siteItems: PaletteItem[] = (browser?.domains ?? [])
      .filter((site) => matches(site.label || site.domain, site.domain, q))
      .slice(0, q ? 8 : 5)
      .map((site) => ({
        id: `site-${site.domain}`,
        label: site.label || site.domain,
        hint: `${site.domain} · ${formatMinutes(site.minutes)}`,
        keywords: `${site.domain} ${site.category}`,
        icon: <Globe2 size={15} />,
        group: "Sites",
        path: `/app/browser/${encodeURIComponent(site.domain)}?days=90`,
      }));

    if (!q) {
      const recentItems: PaletteItem[] = recent
        .filter((page) => PAGES.some((known) => known.path === page.path))
        .map((page) => {
          const known = PAGES.find((item) => item.path === page.path);
          return {
            id: `recent-${page.path}`,
            label: page.label,
            hint: "Recently opened",
            icon: known?.icon ?? <Search size={15} />,
            group: "Recent",
            path: page.path,
          };
        });
      if (recentItems.length) result.push({ label: "Recent", items: recentItems });
    }

    if (pageItems.length) result.push({ label: "Pages", items: pageItems });
    if (actionItems.length) result.push({ label: "Actions", items: actionItems });
    if (appItems.length) result.push({ label: "Apps", items: appItems });
    if (siteItems.length) result.push({ label: "Sites", items: siteItems });
    return result;
  }, [query, apps, browser, recent]);

  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (active >= flat.length) setActive(0);
  }, [flat.length, active]);

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.run) {
      item.run();
      setOpen(false);
      return;
    }
    if (item.path) go(item.path);
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((value) => (flat.length ? (value + 1) % flat.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((value) =>
        flat.length ? (value - 1 + flat.length) % flat.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      runItem(flat[active]);
    }
  };

  if (!open) return null;

  let cursor = -1;

  return createPortal(
    <div
      ref={backdropRef}
      className="command-backdrop"
      data-modal-open
      onMouseDown={() => setOpen(false)}
      role="presentation"
    >
      <div
        className="command"
        ref={commandRef}
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="command-input-row">
          <Search size={17} className="command-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search pages, apps and sites…"
            aria-label="Search pages, apps and sites"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-activedescendant={flat[active] ? `command-${flat[active].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="command-close"
            onClick={() => setOpen(false)}
            aria-label="Close search"
          >
            <X size={15} />
          </button>
        </div>

        <div className="command-results" id="command-results" role="listbox">
          {groups.length === 0 ? (
            <p className="command-empty">
              {loadingExtras ? "Searching your apps and sites…" : "No matches."}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="command-group">
                <div className="command-group-label">{group.label}</div>
                {group.items.map((item) => {
                  cursor += 1;
                  const index = cursor;
                  return (
                    <button
                      key={item.id}
                      id={`command-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={active === index}
                      className={`command-item${active === index ? " active" : ""}`}
                      onMouseMove={() => setActive(index)}
                      onClick={() => runItem(item)}
                    >
                      <span className="command-item-icon">{item.icon}</span>
                      <span className="command-item-copy">
                        <strong>{item.label}</strong>
                        {item.hint && <em>{item.hint}</em>}
                      </span>
                      {active === index && (
                        <CornerDownLeft size={13} className="command-enter" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="command-foot">
          <span>
            <kbd>
              <ArrowUp size={10} />
            </kbd>
            <kbd>
              <ArrowDown size={10} />
            </kbd>
            to move
          </span>
          <span>
            <kbd>
              <CornerDownLeft size={10} />
            </kbd>
            to open
          </span>
          <span>
            <kbd>esc</kbd> to close
          </span>
          <span className="command-foot-brand">liveit quick search</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
