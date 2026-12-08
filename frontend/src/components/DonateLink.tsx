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
  onDonate,
}: {
  className?: string;
  onDonate?: () => void;
}) {
  const href = LEGAL.donateUrl;
  const ready = !href.includes("CHANGE_ME");
  const icon = <Coffee size={13} aria-hidden="true" />;

  if (!ready) {
    return (
      <span
        className={`${className} donate-link donate-soon`.trim()}
        title="Donate link coming soon"
      >
        {icon}
        Buy me a coffee
      </span>
    );
  }

  return (
    <a
      className={`${className} donate-link`.trim()}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={() => onDonate?.()}
    >
      {icon}
      Buy me a coffee
    </a>
  );
}
