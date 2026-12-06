import type { ReactNode } from "react";

/**
 * Small dashed pill marking a feature that has not shipped yet.
 *
 * Used wherever mobile/phone services and the detailed analysis appear
 * before they are ready, so nothing reads as a live feature by accident.
 */
export function SoonTag({ children = "Coming soon" }: { children?: ReactNode }) {
  return (
    <span className="soon-tag" title="Coming soon">
      {children}
    </span>
  );
}
