import { Suspense, lazy, useRef, useState } from "react";
import { useConfirm, usePresence, useToast } from "../../components/feedback";
import { Icon, type IconName } from "../../components/icons";
import { cx } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { plural } from "../../lib/format";
import { useLibraryMutations } from "../../lib/queries";
import type { LabelInfo, LibraryItem } from "../../types";
import type { CollectionIndex } from "./collections";
import type { Dialog } from "./SelectionActions";

/** Asks for confirmation, then deletes visuels by filename. `onRemoved` runs once they are gone. */
export function useRemoveReferences(onRemoved: (names: string[]) => void) {
  const { remove } = useLibraryMutations();
  const toast = useToast();
  const confirm = useConfirm();

  async function removeNames(names: string[]) {
    const ok = await confirm({
      title: names.length > 1 ? `Supprimer ${names.length} visuels ?` : "Supprimer ce visuel ?",
      body: (
        <>
          <p>{names.length > 1 ? "Ils seront retirés" : `« ${names[0]} » sera retiré`} de la surveillance, avec les correspondances et décisions associées.</p>
          <p className="mt-2 font-medium">Cette action est définitive.</p>
        </>
      ),
      confirm: "Supprimer",
      danger: true,
    });
    if (!ok) return;
    const pending = toast.loading(names.length > 1 ? `Suppression de ${names.length} visuels…` : "Suppression du visuel…");
    remove.mutate(names, {
      onSuccess: (result) => {
        toast.update(pending, { tone: "success", message: result.deleted > 1 ? `${result.deleted} visuels supprimés` : "Visuel supprimé" });
        onRemoved(names);
      },
      onError: (error) => toast.update(pending, { tone: "error", message: "La suppression n'a pas abouti", description: errorMessage(error) }),
    });
  }

  return { removeNames, removing: remove.isPending };
}

/** Loaded when the bar first asks for a dialog or its menu: the dialogs are not part of the library page's first load. */
const SelectionActions = lazy(() => import("./SelectionActions").then((module) => ({ default: module.SelectionActions })));

type BarProps = {
  items: LibraryItem[];
  /** How many visuals the filters leave: what "Tout sélectionner" takes. */
  visibleCount: number;
  folders: CollectionIndex;
  folderCounts: Record<string, number>;
  labels: LabelInfo[];
  onSelectAll: () => void;
  onClear: () => void;
  removing: boolean;
  onRemove: (names: string[]) => Promise<void>;
};

function Act(props: { icon: IconName; label: string; danger?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={props.disabled} onClick={props.onClick} className={cx("flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13.5px] transition-colors duration-(--motion-fast) disabled:opacity-50", props.danger ? "text-expired hover:bg-expired-soft" : "hover:bg-sunk")}>
      <Icon name={props.icon} size={16} /> {props.label}
    </button>
  );
}

/**
 * The selection is a pill that rises at the bottom of the page, as in "À traiter": it floats over the cards without moving them, says how
 * many are ticked, and holds the four actions people reach for; the rest is under "Plus".
 */
export function SelectionBar({ items, visibleCount, folders, folderCounts, labels, onSelectAll, onClear, removing, onRemove }: BarProps) {
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [loaded, setLoaded] = useState(false);
  const presence = usePresence(items.length > 0);
  const count = useRef(0); // the count stays on screen while the bar leaves
  if (items.length) count.current = items.length;
  if (!presence.mounted) return null;
  const ask = (next: Dialog) => {
    setLoaded(true);
    setDialog(next);
  };
  return (
    // No height of its own: the bar floats over the end of the page without pushing anything.
    <div className="sticky bottom-6 z-30 h-0">
      <div className="absolute inset-x-0 bottom-0 flex justify-center">
        <div
          role="toolbar"
          aria-label="Actions sur la sélection"
          onAnimationEnd={presence.onAnimationEnd}
          className={cx("flex max-w-full flex-wrap items-center gap-x-1 gap-y-1 rounded-xl border border-line-strong bg-paper py-1.5 pl-4 pr-1.5 shadow-[0_8px_24px_-12px_rgb(26_51_0/0.25)]", presence.leaving ? "fade-out pointer-events-none" : "rise-in")}
        >
          <span className="mr-2 text-[13.5px] tabular-nums" aria-live="polite">{plural(count.current, "sélectionné")}</span>
          {items.length < visibleCount ? <button type="button" className="mr-2 whitespace-nowrap text-[13px] text-ink-soft underline underline-offset-2" onClick={onSelectAll}>Tout ({visibleCount.toLocaleString("fr-FR")})</button> : null}
          <Act icon="folders" label="Collection" onClick={() => ask("folder")} />
          <Act icon="calendar" label="Échéance" onClick={() => ask("date")} />
          <Act icon="download" label="Télécharger" onClick={() => ask("zip")} />
          <div className="relative">
            <Act icon="down" label="Plus" onClick={() => { setLoaded(true); setMenu(!menu); }} />
            {loaded ? (
              <Suspense fallback={null}>
                <SelectionActions open={menu} onClose={() => setMenu(false)} items={items} folders={folders} folderCounts={folderCounts} labels={labels} onDone={onClear} dialog={dialog} setDialog={setDialog} />
              </Suspense>
            ) : null}
          </div>
          <Act icon="trash" danger disabled={removing} label={removing ? "Suppression…" : "Supprimer"} onClick={() => void onRemove(items.map((item) => item.filename))} />
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-ink-soft hover:bg-sunk hover:text-ink" aria-label="Quitter la sélection" onClick={onClear}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
