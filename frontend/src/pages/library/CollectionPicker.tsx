import { useCallback, useRef, useState } from "react";
import { Link } from "react-router";
import { useOutsideClose } from "../../components/Dropdown";
import { usePresence } from "../../components/feedback";
import { Icon } from "../../components/icons";
import { cx } from "../../components/ui";
import { useOrg } from "../../lib/org";
import type { LibraryView } from "./view";

type Choice = { id: string; label: string; count: number; depth: number };

/** Every collection, parents before children, with how deep each one sits. */
function flatten(view: LibraryView): Choice[] {
  const out: Choice[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const collection of view.folders.children.get(parent) ?? []) {
      out.push({ id: collection.id, label: collection.name, count: view.folderCounts[collection.id] ?? 0, depth });
      walk(collection.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * Where to look: one button that says so, and under it a list of every collection (all three levels, with a search, so long names have
 * the width they need). Only for browsing; collections are managed in the settings.
 */
export function CollectionPicker({ view }: { view: LibraryView }) {
  const { admin, link } = useOrg();
  const [open, setOpen] = useState(false);
  const [needle, setNeedle] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const menu = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  useOutsideClose(open, root, close);
  const all = flatten(view);
  const words = needle.trim().toLowerCase();
  // Typing flattens the list: a match is shown wherever it sits.
  const rows: Choice[] = words
    ? all.filter((row) => row.label.toLowerCase().includes(words)).map((row) => ({ ...row, depth: 0 }))
    : [{ id: "all", label: "Tous les visuels", count: view.folderCounts.all, depth: 0 }, ...(view.folderCounts.none || view.scope === "none" ? [{ id: "none", label: "Non classés", count: view.folderCounts.none, depth: 0 }] : []), ...all];
  const current = view.scope === "all" ? "toutes" : view.scope === "none" ? "non classés" : view.folders.byId.get(view.scope)?.name ?? "toutes";
  return (
    <div ref={root} className="relative w-full sm:w-60" onKeyDown={(event) => event.key === "Escape" && close()}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-9 w-full items-center gap-2 rounded-lg border border-line-strong bg-paper px-3 text-left text-sm hover:bg-sunk"
      >
        <Icon name="folders" size={15} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate">Collection : {current}</span>
        <Icon name="chevrons" size={14} className="shrink-0 text-muted" />
      </button>
      {menu.mounted ? (
        <div
          role="dialog"
          aria-label="Collections"
          inert={menu.leaving}
          onAnimationEnd={menu.onAnimationEnd}
          className={cx("absolute top-full left-0 z-50 mt-1 w-[min(25rem,calc(100vw-2rem))] rounded-xl border border-line-strong bg-paper p-2 shadow-float", menu.leaving ? "fade-out" : "fade-in")}
        >
          <input type="search" autoFocus aria-label="Chercher une collection" placeholder="Chercher une collection" value={needle} onChange={(event) => setNeedle(event.target.value)} className="mb-1 h-9 w-full rounded-lg bg-sunk px-3 text-sm outline-none placeholder:text-faint" />
          <ul className="max-h-80 overflow-auto">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-current={view.scope === row.id ? "true" : undefined}
                  onClick={() => { view.setScope(row.id); setNeedle(""); close(); }}
                  style={{ paddingLeft: 10 + row.depth * 16 }}
                  className={cx("flex w-full items-baseline justify-between gap-4 rounded-lg py-1.5 pr-2.5 text-left text-[13.5px] transition-colors duration-(--motion-fast)", view.scope === row.id ? "bg-selected font-medium" : "hover:bg-sunk", row.depth > 0 && "text-ink-soft")}
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{row.label}</span>
                  <span className="font-mono text-[11.5px] text-muted tabular">{row.count.toLocaleString("fr-FR")}</span>
                </button>
              </li>
            ))}
            {!rows.length ? <li className="px-2.5 py-2 text-[13px] text-muted">Aucune collection ne correspond.</li> : null}
          </ul>
          {!all.length ? (
            <p className="px-2.5 pt-1 pb-0.5 text-[12.5px] text-muted">
              {admin ? <>Créez vos collections dans les <Link to={`${link("settings")}?section=collections`} className="underline underline-offset-2">réglages</Link>.</> : "Pas encore de collection."}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
