import { useEffect, useRef, useState } from "react";

/**
 * A figure that counts up to its value (and from one value to the next when it changes) instead of appearing. `from` is where the
 * first count starts; with « réduire les animations » the value is shown at once. Left-aligned and tabular: the digits do not dance.
 */
export function Num(props: { value: number; from?: number; ms?: number }) {
  const [shown, setShown] = useState(props.from ?? props.value);
  const last = useRef(shown);
  const { value, ms = 700 } = props;
  useEffect(() => {
    const start = last.current;
    if (start === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      last.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      last.current = Math.round(start + (value - start) * (1 - (1 - p) ** 3));
      setShown(last.current);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return <span className="tabular">{shown.toLocaleString("fr-FR")}</span>;
}
