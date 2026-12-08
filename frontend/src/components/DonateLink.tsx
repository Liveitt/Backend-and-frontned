import { Coffee } from "lucide-react";
import { LEGAL } from "../legal";

/**
 * The "Buy me a coffee" donate link. Liveit is free and takes no payments;
 * this is an optional tip to the operator. While `LEGAL.donateUrl` still
 * holds the CHANGE_ME placeholder it renders as a non-interactive
 * "coming soon" pill, so no visitor ever hits a dead link.
 */
export function DonateLink({
  className = "",
  label = "Buy me a coffee",
  onDonate,
}: {
  className?: string;
  label?: string;
  onDonate?: () => void;
}) {
  const href = LEGAL.donateUrl;
  const ready = !href.includes("CHANGE_ME");
  const icon = <Coffee size={13} aria-hidden="true" />;
  const accessibleLabel = label || "Buy me a coffee";

  if (!ready) {
    return (
      <span
        className={`${className} donate-link donate-soon`.trim()}
        title="Donate link coming soon"
      >
        {icon}
        {label}
      </span>
    );
  }

  return (
    <a
      className={`${className} donate-link`.trim()}
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={() => onDonate?.()}
    >
      {icon}
      {label}
    </a>
  );
}
