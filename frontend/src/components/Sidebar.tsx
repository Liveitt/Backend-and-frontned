import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  CalendarDays,
  ChevronDown,
  Globe2,
  House,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  Sparkles,
  Target,
} from "lucide-react";
import { NavLink } from "react-router-dom";

const PRIMARY = [
  { to: "/app", label: "Home", icon: House, end: true },
  { to: "/app/activity", label: "Activity", icon: Activity, end: false },
  { to: "/app/focus", label: "Focus", icon: Target, end: false },
];

const EXPLORE = [
  { to: "/app/insights", label: "Insights", icon: Sparkles, end: false },
  { to: "/app/day", label: "Average day", icon: CalendarDays, end: false },
  { to: "/app/browser", label: "Browser", icon: Globe2, end: false },
];

const STORAGE_KEY = "liveit.sidebar.collapsed";
const EXPLORE_KEY = "liveit.sidebar.explore";

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* storage can be unavailable in private mode */
  }
}

type Item = (typeof PRIMARY)[number];

function SidebarLink({ item }: { item: Item }) {
  const { to, label, icon: Icon, end } = item;
  return (
    <NavLink
      to={to}
      end={end}
      aria-label={label}
      title={label}
      className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <motion.span
              layoutId="nav-pill"
              className="nav-pill"
              transition={{ type: "spring", stiffness: 430, damping: 36 }}
            />
          )}
          <Icon size={17} strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
          <span className="nav-label">{label}</span>
        </>
      )}
    </NavLink>
  );
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(() => readFlag(STORAGE_KEY, false));
  const [showExplore, setShowExplore] = useState(() =>
    readFlag(EXPLORE_KEY, true),
  );

  useEffect(() => writeFlag(STORAGE_KEY, collapsed), [collapsed]);
  useEffect(() => writeFlag(EXPLORE_KEY, showExplore), [showExplore]);

  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const isApple =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  const shortcut = isApple ? "⌘K" : "Ctrl K";

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`}>
      <div className="sidebar-brand">
        <span className="brand-mark">
          <span className="brand-pulse" />
        </span>
        <span className="brand-word">
          liveit<span>.</span>
        </span>
      </div>

      <nav className="sidebar-nav" aria-label="Primary">
        <button
          type="button"
          className="nav-search"
          onClick={() => window.dispatchEvent(new Event("liveit:command"))}
          aria-label="Quick search (Control or Command plus K)"
          title={`Quick search — ${shortcut}`}
        >
          <Search size={16} aria-hidden="true" />
          <span className="nav-search-label">Search</span>
          <kbd className="nav-search-kbd">{shortcut}</kbd>
        </button>

        <span className="nav-section-label">Daily</span>
        {PRIMARY.map((item) => (
          <SidebarLink key={item.to} item={item} />
        ))}

        <button
          type="button"
          className="nav-explore-toggle"
          aria-expanded={showExplore}
          onClick={() => setShowExplore((value) => !value)}
        >
          <span className="nav-section-label nav-section-label-inline">More</span>
          <ChevronDown
            size={13}
            className={showExplore ? "flip" : ""}
            aria-hidden="true"
          />
        </button>
        {showExplore && (
          <div className="nav-explore-items">
            {EXPLORE.map((item) => (
              <SidebarLink key={item.to} item={item} />
            ))}
          </div>
        )}

        <div className="nav-spacer" />

        <SidebarLink
          item={{
            to: "/app/settings",
            label: "Settings",
            icon: Settings2,
            end: false,
          }}
        />
      </nav>

      <div className="sidebar-foot">
        <button
          type="button"
          className="sidebar-collapse"
          onClick={() => setCollapsed((value) => !value)}
          aria-label={toggleLabel}
          title={toggleLabel}
        >
          {collapsed ? (
            <PanelLeftOpen size={16} />
          ) : (
            <PanelLeftClose size={16} />
          )}
          <span>Collapse</span>
        </button>
      </div>
    </aside>
  );
}
