import { motion } from "framer-motion";

interface Option {
  value: string;
  label: string;
}

interface Props {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  layoutId: string;
  label?: string;
}

export function Segmented({ options, value, onChange, layoutId, label }: Props) {
  return (
    <div className="segmented" role="group" aria-label={label ?? "View"}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            className={active ? "active" : ""}
            onClick={() => onChange(option.value)}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="segmented-pill"
                transition={{ type: "spring", stiffness: 430, damping: 34 }}
              />
            )}
            <span className="segmented-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
