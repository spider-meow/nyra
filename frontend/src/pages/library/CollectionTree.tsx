import { Link } from "react-router";
import { Icon } from "../../components/icons";
import { cx } from "../../components/ui";
import { useOrg } from "../../lib/org";
import type { Collection } from "../../types";
import type { LibraryView } from "./view";

/** The library's rail, brandcenter style: "Tous", "Non classés", then the three levels as an accordion. Only for browsing; collections are managed in the settings. */
export function CollectionTree({ view }: { view: LibraryView }) {
  const { admin, link } = useOrg();
  const { folders, folderCounts, scope } = view;
  const top = folders.children.get(null) ?? [];

  // A function, not a component: it calls itself for the levels below.
  // Accordion: a folder is open while the folder being looked at is itself or below it, so only one family is open.
  function node(collection: Collection, depth: number) {
    const kids = folders.children.get(collection.id) ?? [];
    const expanded = folders.subtree(collection.id).includes(scope);
    return (
      <li key={collection.id} className={depth === 1 ? "rounded-xl border border-line bg-paper p-1" : undefined}>
        <Row depth={depth} active={scope === collection.id} label={collection.name} count={folderCounts[collection.id] ?? 0} onSelect={() => view.setScope(collection.id)} chevron={kids.length ? { expanded } : undefined} />
        {expanded && kids.length ? <ul className="fade-in">{kids.map((child) => node(child, depth + 1))}</ul> : null}
      </li>
    );
  }

  return (
    <nav aria-label="Collections" className="mb-5 lg:mb-0">
      <ul className="flex flex-col gap-0.5">
        <li><Row depth={1} active={scope === "all"} label="Tous les visuels" count={folderCounts.all} onSelect={() => view.setScope("all")} /></li>
        {folderCounts.none || scope === "none" ? <li><Row depth={1} active={scope === "none"} label="Non classés" count={folderCounts.none} onSelect={() => view.setScope("none")} /></li> : null}
        {top.map((collection) => node(collection, 1))}
      </ul>
      {!top.length ? (
        <p className="mt-2 px-2.5 text-[12.5px] text-muted">
          {admin ? <>Créez vos collections dans les <Link to={`${link("settings")}?section=collections`} className="underline underline-offset-2">réglages</Link>.</> : "Pas encore de collection."}
        </p>
      ) : null}
    </nav>
  );
}

function Row(props: { depth: number; active: boolean; label: string; count: number; onSelect: () => void; chevron?: { expanded: boolean } }) {
  return (
    <div className={cx("flex items-center rounded-lg text-[13.5px] transition-colors duration-(--motion-fast)", props.active ? "bg-selected font-medium text-ink" : "text-ink-soft hover:bg-sunk")} style={{ paddingLeft: (props.depth - 1) * 14 }}>
      {props.chevron ? (
        <span aria-hidden className="grid h-7 w-6 shrink-0 place-items-center text-muted">
          <Icon name="arrow" size={12} className={cx("transition-transform", props.chevron.expanded && "rotate-90")} />
        </span>
      ) : <span className="w-6 shrink-0" />}
      <button type="button" onClick={props.onSelect} aria-current={props.active ? "true" : undefined} aria-expanded={props.chevron?.expanded} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-2 text-left">
        <span className="min-w-0 [overflow-wrap:anywhere]">{props.label}</span>
        <span className="ml-auto text-[11.5px] text-muted tabular">{props.count.toLocaleString("fr-FR")}</span>
      </button>
    </div>
  );
}
