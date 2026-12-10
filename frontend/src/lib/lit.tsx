import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { cx } from "../components/ui";

type Box = { x: number; y: number; w: number; h: number };

/**
 * The place of the lit entry of a list (the menu's page, the chosen option of a toggle), measured against `root`: the
 * mark that sits behind the entries slides there instead of the highlight jumping. `selector` finds the lit entry; `key`
 * is what changes when another one is lit. A mark that arrives with the first measure does not slide in from the corner.
 */
export function useLit<T extends HTMLElement>(selector: string, key: unknown): { root: RefObject<T | null>; box: Box | null; armed: boolean } {
  const root = useRef<T>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [armed, setArmed] = useState(false);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      const lit = element.querySelector<HTMLElement>(selector);
      const to = lit?.getBoundingClientRect();
      const from = element.getBoundingClientRect();
      setBox(lit && to && to.width ? { x: to.left - from.left + element.scrollLeft, y: to.top - from.top, w: to.width, h: to.height } : null);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [selector, key]);
  const shown = box !== null;
  useEffect(() => {
    if (!shown) return setArmed(false);
    const frame = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  return { root, box, armed };
}

/** The sliding highlight behind the lit entry. Put it first in a `relative` container, under the entries. */
export function LitMark(props: { box: Box | null; armed: boolean; className?: string; fit?: boolean; underline?: boolean }) {
  const { box, armed } = props;
  return (
    <span
      aria-hidden
      className={cx(
        "pointer-events-none absolute top-0 left-0",
        props.underline ? "h-0.5" : "rounded-lg",
        armed && (props.fit ? "transition-[transform,width,opacity] duration-(--motion-move) ease-(--ease-enter)" : "transition-[transform,opacity] duration-(--motion-move) ease-(--ease-enter)"),
        props.className,
      )}
      style={box ? { width: box.w, ...(props.underline ? {} : { height: box.h }), transform: `translate(${box.x}px, ${props.underline ? box.y + box.h - 2 : box.y}px)`, opacity: 1 } : { opacity: 0 }}
    />
  );
}
