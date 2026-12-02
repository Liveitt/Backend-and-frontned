import type { CategoryRow } from "../types";
import { formatMinutes, formatNumber } from "../utils";

export function CategoryBreakdown({
  categories,
  compact = false,
  suffix = " / day",
  perDay = true,
}: {
  categories: CategoryRow[];
  compact?: boolean;
  suffix?: string;
  perDay?: boolean;
}) {
  if (categories.length === 0) {
    return <p className="empty-note">No category data yet.</p>;
  }

  return (
    <div className={`category-list${compact ? " compact" : ""}`}>
      {categories.map((category) => (
        <div className="category-row" key={category.category}>
          <div className="category-head">
            <strong>{category.category}</strong>
            <span>
              {formatMinutes(category.avg_minutes)}
              {suffix}
            </span>
          </div>
          <div className="category-bar">
            <span
              style={{
                width: `${Math.min(100, Math.max(2, category.share_pct))}%`,
              }}
            />
          </div>
          <div className="category-meta">
            <span>{category.share_pct}% of app time</span>
            {!compact && (
              <span>{formatMinutes(category.total_minutes)} total</span>
            )}
            <span>
              {category.apps.length}{" "}
              {category.apps.length === 1 ? "app" : "apps"}
            </span>
            {category.avg_reels > 0 && (
              <span>
                {formatNumber(category.avg_reels)} reels{perDay ? "/day" : ""}
              </span>
            )}
            {category.avg_opens > 0 && (
              <span>
                {formatNumber(category.avg_opens)} opens{perDay ? "/day" : ""}
              </span>
            )}
          </div>
          <div className="category-apps">
            {category.apps.slice(0, 6).map((app) => (
              <span
                key={app.package}
                className={app.focus ? "focus" : undefined}
              >
                {app.app_name}
                {app.focus ? " · focus" : ""}
              </span>
            ))}
            {category.apps.length > 6 && (
              <span>+{category.apps.length - 6} more</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
