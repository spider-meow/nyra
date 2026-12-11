import { useEffect, useRef, type PointerEvent } from "react";
import { Icon } from "../../components/icons";
import { Button, FadeImage, Skeleton, StatusBadge, cx, statusDot } from "../../components/ui";
import { rightsText } from "../../lib/format";
import { useOrg } from "../../lib/org";
import type { LibraryItem, Status } from "../../types";
import { visualLink } from "./address";
import { useCopyLink } from "./copyLink";
import type { LibraryView } from "./view";

/** One photo per tile, five to a row at the widest layout: the photographs are the page. */
export const PHOTOS = "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5";

type Props = {
  view: LibraryView;
  thumbs: Record<string, string>;
  selected: Set<string>;
  setSelected: (selected: Set<string>) => void;
  onEdit: (item: LibraryItem) => void;
};

/** The photos (first page of them), "show more" and the empty-result message. */
export function LibraryGrid({ view, thumbs, selected, setSelected, onEdit }: Props) {
  const { visible, shown, tab, filtering } = view;

  function toggle(filename: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(filename);
    else next.delete(filename);
    setSelected(next);
  }

  return (
    <>
      <ul className={PHOTOS}>
        {visible.slice(0, shown).map((item) => (
          <ReferenceCard key={item.id} item={item} thumbUrl={thumbs[item.filename]} checked={selected.has(item.filename)} anySelected={selected.size > 0} onEdit={onEdit} onToggle={toggle} />
        ))}
      </ul>
      {visible.length > shown ? (
        <div className="mt-6 text-center">
          <Button onClick={view.showMore}>Afficher plus · {shown}/{visible.length}</Button>
        </div>
      ) : null}
      {!visible.length ? (
        <p className="py-10 text-center text-sm text-muted">
          {tab === "expired" && !filtering ? "Aucun visuel expiré : tout ce que vous surveillez est encore sous droits." : "Aucun visuel ne correspond à ces filtres."}
        </p>
      ) : null}
    </>
  );
}

/** The first load of a tile: the same square. */
export function ReferenceCardSkeleton() {
  return <li aria-hidden><Skeleton className="aspect-square rounded-xl" /></li>;
}

const LONG_PRESS_MS = 450;
const MOVE_LIMIT_PX = 10;

/**
 * A finger held on a card: there is no hover on a phone, so this is how a selection starts. A move past a few pixels (a scroll) or
 * a lift cancels it. `wasLongPress` is true once after it fired: the click that follows the lift must not also open the card.
 */
function useLongPress(onLongPress: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    origin.current = null;
  };
  useEffect(() => cancel, []);
  return {
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        if (event.pointerType !== "touch") return;
        fired.current = false;
        origin.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => {
          fired.current = true;
          onLongPress();
        }, LONG_PRESS_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (origin.current && Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) > MOVE_LIMIT_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (event: { preventDefault: () => void }) => {
        if (fired.current || origin.current) event.preventDefault(); // the browser's own menu on a long press
      },
    },
    wasLongPress: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
  };
}

type CardProps = {
  item: LibraryItem;
  /** Undefined until the signed URL arrives, and for good when the reference has no image to show. */
  thumbUrl: string | undefined;
  checked?: boolean;
  anySelected?: boolean;
  onEdit: (item: LibraryItem) => void;
  /** Absent: the card cannot be ticked. */
  onToggle?: (filename: string, checked: boolean) => void;
};

/** What expires soon says so on the photo; everything else is a dot (the colour of the ladder), so the wall stays calm. */
const SOON: Status[] = ["expire", "<30j", "<90j"];

function ReferenceCard({ item, thumbUrl, checked = false, anySelected = false, onEdit, onToggle }: CardProps) {
  const { admin, link } = useOrg();
  const copyLink = useCopyLink();
  const press = useLongPress(() => onToggle?.(item.filename, !checked));
  // In selection mode a tile is ticked or unticked by a touch or a click; outside it, it opens. A long press starts the selection.
  const tick = admin && onToggle !== undefined;
  const open = () => {
    if (tick && press.wasLongPress()) return;
    if (tick && anySelected) onToggle(item.filename, !checked);
    else onEdit(item);
  };
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={open}
        title={item.indexed ? item.filename : `${item.filename} · indexation en attente`}
        className={cx("relative block aspect-square w-full overflow-hidden rounded-xl bg-side text-left transition-shadow duration-(--motion-fast) pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]", checked && "ring-2 ring-ink ring-offset-2 ring-offset-paper")}
        aria-label={`${admin ? (anySelected ? "Cocher" : "Modifier") : "Voir"} ${item.filename}`}
        {...(tick ? press.handlers : {})}
      >
        {thumbUrl ? (
          <span className="block h-full w-full transition-transform duration-(--motion-move) ease-(--ease-enter) group-hover:scale-[1.03]"><FadeImage src={thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" /></span>
        ) : (
          <span className="flex h-full w-full items-center justify-center text-faint"><Icon name="library" size={32} strokeWidth={1.4} /></span>
        )}
        {SOON.includes(item.status) ? (
          <span className="absolute top-2 left-2 rounded-full bg-paper/90 px-2 py-0.5 text-xs"><StatusBadge status={item.status} label={rightsText(item.status, item.days_left)} /></span>
        ) : item.status !== "illimite" ? (
          <span className={cx("absolute top-3 left-3 h-2 w-2 rounded-full ring-2 ring-paper/90", statusDot[item.status])} aria-hidden />
        ) : null}
        <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-t from-black/70 to-transparent px-2.5 pt-7 pb-2 text-[12.5px] text-white">{item.filename}</span>
      </button>
      <button
        type="button"
        aria-label={`Copier le lien de ${item.filename}`}
        title="Copier le lien"
        onClick={() => void copyLink(visualLink(window.location.origin, link("library"), item.id))}
        className="absolute right-2 bottom-8 flex h-7 w-7 items-center justify-center rounded-md bg-paper/90 text-ink-soft opacity-0 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      >
        <Icon name="link" size={15} />
      </button>
      {tick ? (
        <input
          type="checkbox"
          className={cx("absolute top-2 right-2 h-5 w-5 accent-ink transition-opacity", checked || anySelected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100")}
          aria-label={`Sélectionner ${item.filename}`}
          checked={checked}
          onChange={(event) => onToggle(item.filename, event.target.checked)}
        />
      ) : null}
    </li>
  );
}
