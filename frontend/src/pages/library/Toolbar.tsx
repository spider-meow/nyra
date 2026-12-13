import { Link } from "react-router";
import { ContentFilter } from "../../components/Labels";
import { InfoTip } from "../../components/SettingsBlock";
import { Dropdown } from "../../components/Dropdown";
import { Icon } from "../../components/icons";
import { CollectionPicker } from "./CollectionRail";
import { Chip, SearchField } from "../../components/ui";
import { useLabels } from "../../lib/labels";
import { useOrg } from "../../lib/org";
import { TAGS_SHOWN, type Filter, type LibraryView, type Tab } from "./view";

const DEADLINES: { value: Filter | "expire"; label: string }[] = [
  { value: "all", label: "Toutes" },
  { value: "expire", label: "Expirées" },
  { value: "<30j", label: "Sous 30 j" },
  { value: "<90j", label: "Sous 90 j" },
  { value: "ok", label: "Dans les délais" },
  { value: "inconnue", label: "Sans échéance" },
  { value: "illimite", label: "Droits illimités" },
  { value: "unindexed", label: "Pas encore indexés" },
];

const SORTS = [{ value: "expiry", label: "Trier : échéance" }, { value: "name", label: "Trier : nom" }];
const menuButton = "h-9 rounded-lg border border-line-strong bg-paper px-3.5 text-sm hover:bg-sunk";

/** Search, one menu for the deadline (what the tabs and the status chips used to be), one for the sort, then the tag filters and the `#library-tags` suggestions the tag fields use. */
export function LibraryToolbar(props: { view: LibraryView; onTab: (tab: Tab) => void; railOpen: boolean; onUnfold: () => void }) {
  const { admin, link } = useOrg();
  const labels = useLabels().data?.labels ?? [];
  const view = props.view;
  // "Expirées" is the other tab of the library: picking it, or leaving it, changes the tab, and every other choice is a status of the active one.
  const deadline = view.tab === "expired" ? "expire" : view.filter;
  const count = (value: string) => (value === "all" ? view.activeItems.length : value === "expire" ? view.expiredItems.length : value === "unindexed" ? view.activeItems.filter((item) => !item.indexed).length : view.activeItems.filter((item) => item.status === value).length);
  function pick(value: string) {
    if (value === "expire") return props.onTab("expired");
    if (view.tab === "expired") props.onTab("active");
    view.setFilter(value as Filter);
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {/* With the side list on a wide screen the picker is for the narrow ones; with it folded, for all, and a button brings the list back. */}
        <div className={props.railOpen ? "contents lg:hidden" : "contents"}><CollectionPicker view={view} /></div>
        {props.railOpen ? null : (
          <button type="button" aria-label="Afficher la liste des collections" title="Afficher la liste" onClick={props.onUnfold} className="hidden h-9 w-9 place-items-center rounded-lg border border-line-strong text-ink-soft hover:bg-sunk hover:text-ink lg:grid">
            <Icon name="menu" size={16} />
          </button>
        )}
        <SearchField id="lib-search" placeholder="Rechercher : classic decanter, winter…" className="w-full sm:w-64" value={view.query} onChange={view.setQuery} />
        <div className="w-44">
          <Dropdown aria-label="Échéance" className={menuButton} value={deadline} onChange={pick} options={DEADLINES.map((item) => ({ value: item.value, label: <>{item.label} <span className="font-mono text-xs text-muted tabular">{count(item.value)}</span></> }))} trigger={`Échéance : ${DEADLINES.find((item) => item.value === deadline)?.label.toLowerCase()}`} />
        </div>
        <div className="w-44 sm:ml-auto">
          <Dropdown aria-label="Trier par" className={menuButton} value={view.sort} onChange={(value) => view.setSort(value as "expiry" | "name")} options={SORTS} />
        </div>
      </div>

      {view.tab === "expired" ? (
        <p className="fade-in mb-3 flex items-center gap-2 text-sm">
          <Link to={`${link("review")}?status=expire`} className="font-medium text-ink underline underline-offset-2">Voir ce qui est encore en ligne</Link>
          <InfoTip>
            Ces visuels ne sont plus sous droits, mais les sites continuent d'être comparés à eux : ceux qui y sont encore en ligne sont dans « À traiter ».
            {admin ? " Pour en renouveler un, donnez-lui une nouvelle échéance : il revient dans les visuels actifs." : ""}
          </InfoTip>
        </p>
      ) : null}

      <TagFilters view={view} />
      <ContentFilter labels={labels} counts={view.contentCounts} value={view.content} onChange={view.setContent} />

      <datalist id="library-tags">
        {view.libraryTags.map(([tag]) => <option key={tag} value={tag} />)}
      </datalist>
    </>
  );
}

function TagFilters({ view }: { view: LibraryView }) {
  if (!view.poolTags.length) return <div className="mb-5" />;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2" role="group" aria-label="Filtrer par tag">
      <span className="text-[12.5px] text-muted">Tags</span>
      {(view.allTags ? view.poolTags : view.poolTags.slice(0, TAGS_SHOWN)).map(([tag, count]) => (
        <Chip key={tag} active={view.activeTags.includes(tag)} count={count} onClick={() => view.toggleTag(tag)}>{tag}</Chip>
      ))}
      {view.poolTags.length > TAGS_SHOWN ? (
        <button type="button" className="text-[13px] text-muted underline underline-offset-2 hover:text-ink" onClick={view.toggleAllTags}>
          {view.allTags ? "Moins de tags" : `Voir les ${view.poolTags.length} tags`}
        </button>
      ) : null}
      {view.untaggedCount ? (
        <Chip active={view.untagged} count={view.untaggedCount} onClick={view.toggleUntagged}>Sans tag</Chip>
      ) : null}
    </div>
  );
}
