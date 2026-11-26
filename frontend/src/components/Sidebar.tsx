import { motion } from "framer-motion";
import { Activity, House, Settings2, Target, Users } from "lucide-react";
import { NavLink } from "react-router-dom";

const items = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/activity", label: "Activity", icon: Activity, end: false },
  { to: "/focus", label: "Focus", icon: Target, end: false },
  { to: "/community", label: "Community", icon: Users, end: false },
  { to: "/settings", label: "Settings", icon: Settings2, end: false },
];

export function Sidebar() {
  const date = new Date().toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  return (
    <aside className="sidebar">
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
                <span>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="sidebar-foot">
        <span className="sidebar-date">{date}</span>
      </div>
    </aside>
  );
}
