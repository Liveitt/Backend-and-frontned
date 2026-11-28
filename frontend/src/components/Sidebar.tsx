import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  CalendarDays,
  Globe2,
  House,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  Sparkles,
  Target,
} from "lucide-react";
import { NavLink } from "react-router-dom";

const items = [
  { to: "/app", label: "Home", icon: House, end: true },
  { to: "/app/insights", label: "Insights", icon: Sparkles, end: false },
  { to: "/app/day", label: "Avg usage", icon: CalendarDays, end: false },
  { to: "/app/activity", label: "Activity", icon: Activity, end: false },
  { to: "/app/browser", label: "Browser", icon: Globe2, end: false },
  { to: "/app/focus", label: "Focus", icon: Target, end: false },
  { to: "/app/settings", label: "Settings", icon: Settings2, end: false },
];

const STORAGE_KEY = "liveit.sidebar.collapsed";

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
    } catch {
      /* storage can be unavailable in private mode */
    }
  }, [collapsed]);

  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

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
        {items.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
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
        ))}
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
