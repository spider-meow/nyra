import { Bar, Button, Card, ConfidenceBadge, DecisionBadge, EmptyState, Skeleton, StatusBadge, Thumb, cx } from "../../components/ui";
import { InfoTip } from "../../components/SettingsBlock";
import { daysText, plural } from "../../lib/format";
import type { NotFoundItem } from "../../types";
import type { ReviewView, Row } from "./view";

/** The photos to confirm (first `shown`), one line each, with "Afficher plus" and the total. */
export function OccurrenceList(props: { view: ReviewView }) {
  const { rows, shown, selectedKey, select, showMore, listRef, checkedRows, toggle } = props.view;
  const checked = new Set(checkedRows.map((row) => row.key));
  return (
    <div className="self-start rounded-xl border border-line bg-paper">
      <div ref={listRef} role="listbox" aria-label="Photos trouvées en ligne" className="flex flex-col gap-1 p-2">
        {rows.slice(0, shown).map((row) => (
          <PhotoRow key={row.key} row={row} selected={row.key === selectedKey} checked={checked.has(row.key)} anyChecked={checked.size > 0} onSelect={select} onToggle={toggle} />
        ))}
      </div>
      {rows.length > shown ? (
        <div className="border-t border-line p-3 text-center">
          <Button size="sm" onClick={showMore}>Afficher plus · {shown}/{rows.length}</Button>
        </div>
      ) : null}
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{plural(rows.length, "photo")}</p>
    </div>
  );
}

/** The first load of `OccurrenceList`: the same box and rows (thumbnail, two lines, a badge), a bar in place of every word. */
export function OccurrenceListSkeleton() {
  return (
    <div className="self-start rounded-xl border border-line bg-paper" aria-hidden>
      <div className="flex flex-col gap-1 p-2">
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <div key={key} className="flex w-full items-center gap-3.5 rounded-lg py-2.5 pl-10 pr-3">
            <Skeleton className="h-[46px] w-[46px] shrink-0 rounded-md" />
            <span className="min-w-0 flex-1"><span className="block text-sm"><Bar width="60%" /></span><span className="mt-0.5 block text-xs"><Bar width="80%" /></span></span>
            <Skeleton className="h-[22px] w-[72px] shrink-0 rounded-full" />
          </div>
        ))}
      </div>
      <p className="border-t border-line px-4 py-2.5 text-xs"><Bar width="4rem" /></p>
    </div>
  );
}

/** Where the photo was found and how many references it matches, with how sure the match is (and the decision, once there is one). */
function PhotoRow(props: { row: Row; selected: boolean; checked: boolean; anyChecked: boolean; onSelect: (key: string) => void; onToggle: (key: string) => void }) {
  const { row } = props;
  const { versions } = row.hit;
  const references = row.others.length + 1;
  return (
    <div
      className={cx(
        "group flex w-full items-center rounded-lg",
        props.selected ? "bg-selected shadow-[inset_0_0_0_1px_rgb(26_51_0/0.1)]" : "hover:bg-sunk",
        row.hit.decision === "ecarte" && "opacity-55",
      )}
    >
      {/* The room of the box is always there (nothing shifts when it shows); it shows on hover, on focus and once something is ticked. */}
      <label className="flex h-full shrink-0 cursor-pointer items-center py-2.5 pl-3 pr-1 pointer-coarse:px-4">
        <input
          type="checkbox"
          aria-label={`Sélectionner ${row.group.filename}`}
          checked={props.checked}
          onChange={() => props.onToggle(row.key)}
          className={cx(
            "h-4 w-4 accent-ink transition-opacity duration-[var(--motion-base)] focus-visible:opacity-100 group-hover:opacity-100",
            props.anyChecked ? "opacity-100" : "opacity-0 pointer-coarse:opacity-100",
          )}
        />
      </label>
      <button
        data-key={row.key}
        type="button"
        role="option"
        aria-selected={props.selected}
        onClick={() => props.onSelect(row.key)}
        className="flex min-w-0 flex-1 items-center gap-3.5 py-2.5 pl-2 pr-3 text-left"
      >
        <Thumb src={row.hit.site_thumb} size={46} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium sm:truncate">Trouvée sur {versions.length > 4 ? plural(versions.length, "version") : versions.join(", ")}</span>
          <span className="mt-0.5 block text-xs text-muted sm:truncate">{plural(row.hit.file_count, "fichier")} · correspond à {plural(references, "référence")}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-1.5">
          <ConfidenceBadge confidence={row.hit.confidence} />
          {row.hit.decision ? <DecisionBadge decision={row.hit.decision} /> : null}
        </span>
      </button>
    </div>
  );
}

/** References no occurrence was found for. */
export function MissingList(props: { items: NotFoundItem[] }) {
  if (!props.items.length) return <EmptyState title="Aucun visuel manquant" body="Toutes les références de cette fenêtre ont au moins une occurrence en ligne." />;
  return (
    <Card padded={false} className="overflow-hidden">
      <h2 className="flex items-center gap-2 border-b border-line px-5 py-3.5 text-sm font-medium">
        Visuels retrouvés nulle part
        <InfoTip>« Pas encore comparé » signifie qu'ils ont été ajoutés après la dernière comparaison : ce n'est pas une preuve d'absence.</InfoTip>
      </h2>
      <ul className="divide-y divide-line">
        {props.items.map((item) => (
          <li key={item.reference_id} className="flex items-center gap-3 px-5 py-3">
            <Thumb src={item.ref_thumb} size={40} />
            <span className="min-w-0 flex-1 truncate text-sm">{item.filename}</span>
            <StatusBadge status={item.status} label={daysText(item.days_left)} />
            <span className={cx("w-36 shrink-0 text-right text-xs", item.compared ? "text-muted" : "text-urgent")}>
              {item.compared ? "Comparé, rien trouvé" : "Pas encore comparé"}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
