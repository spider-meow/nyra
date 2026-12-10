import { useRef } from "react";
import { usePresence } from "../../components/feedback";
import { Button, cx } from "../../components/ui";
import { plural } from "../../lib/format";
import type { useDecide } from "./decide";
import type { ReviewView } from "./view";

/** Appears at the bottom of the list as soon as photos are ticked: one decision for all of them, then the ticks are cleared. */
export function BulkBar(props: { view: ReviewView; decide: ReturnType<typeof useDecide> }) {
  const { checkedRows, clearChecked, review } = props.view;
  const presence = usePresence(checkedRows.length > 0);
  // The count stays on screen while the bar leaves.
  const count = useRef(0);
  if (checkedRows.length) count.current = checkedRows.length;
  if (!presence.mounted) return null;

  const apply = (decision: "retenu" | "ecarte") => {
    props.decide.many(checkedRows, decision);
    clearChecked();
  };
  return (
    // No height of its own: the bar floats over the end of the page without pushing anything.
    <div className="sticky bottom-6 z-30 h-0">
      <div className="absolute inset-x-0 bottom-0 flex justify-center">
        <div
          role="toolbar"
          aria-label="Décision sur la sélection"
          onAnimationEnd={presence.onAnimationEnd}
          className={cx("flex items-center gap-3 rounded-xl border border-line-strong bg-paper py-2 pl-4 pr-2 shadow-[0_8px_24px_-12px_rgb(26_51_0/0.25)]", presence.leaving ? "fade-out pointer-events-none" : "rise-in")}
        >
          <span className="text-[13.5px] tabular-nums">{plural(count.current, "photo sélectionnée", "photos sélectionnées")}</span>
          <Button size="sm" variant="primary" disabled={review.isPending} onClick={() => apply("retenu")}>Confirmer</Button>
          <Button size="sm" disabled={review.isPending} onClick={() => apply("ecarte")}>Faux positif</Button>
          <Button size="sm" variant="ghost" onClick={clearChecked}>Désélectionner</Button>
        </div>
      </div>
    </div>
  );
}
