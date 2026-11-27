import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

interface Props {
  value: number;
  decimals?: number;
  suffix?: string;
  duration?: number;
  format?: (value: number) => string;
}

/**
 * Animates a number with a short ease-out. It always lands on the real value,
 * even if the tab is backgrounded or animations are paused.
 */
export function CountUp({
  value,
  decimals = 0,
  suffix = "",
  duration = 1,
  format,
}: Props) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = useState(0);
  const previous = useRef(0);

  useEffect(() => {
    const from = previous.current;
    const to = value;
    previous.current = value;

    if (reduce || from === to || document.hidden) {
      setDisplay(to);
      return;
    }

    const span = Math.max(0.001, duration) * 1000;
    let start: number | null = null;
    let frame = 0;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      setDisplay(to);
    };

    const step = (now: number) => {
      if (start === null) start = now;
      const progress = Math.min(1, (now - start) / span);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (to - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(step);
      else finish();
    };

    frame = requestAnimationFrame(step);
    // Safety net for reduced/hidden animation loops.
    const fallback = window.setTimeout(finish, span + 150);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
    };
  }, [value, reduce, duration]);

  return (
    <span>
      {format
        ? format(display)
        : display.toLocaleString("en-US", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          }) + suffix}
    </span>
  );
}
