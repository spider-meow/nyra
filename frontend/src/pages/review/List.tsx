import { Bar, Button, Card, ConfidenceBadge, DecisionBadge, EmptyState, FadeImage, Skeleton, StatusBadge, Thumb, cx, statusDot } from "../../components/ui";
import { InfoTip } from "../../components/SettingsBlock";
import { daysText, plural, rightsText } from "../../lib/format";
import type { NotFoundItem, Status } from "../../types";
import type { useDecide } from "./decide";
import type { ReviewView, Row } from "./view";

/** The sections of the grid, worst first: what is expired and still online comes before what only will be. */
export const SECTION_ORDER: Status[] = ["expire", "<30j", "<90j", "inconnue", "ok", "illimite"];
const SECTION_TITLE: Record<Status, string> = {
  expire: "Expirés encore en ligne",
  "<30j": "Expirent sous 30 jours",
  "<90j": "Expirent sous 90 jours",
  inconnue: "Sans échéance",
  ok: "Dans les délais",
  illimite: "Droits illimités",
};
const GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3";

/** The photos (first `shown`) as cards, a section per status of the reference, with "Afficher plus" and the total. */
export function OccurrenceList(props: { view: ReviewView; decide: ReturnType<typeof useDecide> }) {
  const { rows, shown, selectedKey, select, showMore, listRef, checkedRows, toggle } = props.view;
  const checked = new Set(checkedRows.map((row) => row.key));
  const sections = SECTION_ORDER.map((status) => ({ status, rows: rows.slice(0, shown).filter((row) => row.group.status === status) })).filter((section) => section.rows.length);
  return (
    <div ref={listRef} className="flex flex-col gap-8">
      {sections.map((section) => (
        <section key={section.status} aria-label={SECTION_TITLE[section.status]}>
          <h2 className="mb-3 flex items-center gap-2 border-b border-line pb-2 text-sm font-medium">
            <span className={cx("h-1.5 w-1.5 rounded-full", statusDot[section.status])} aria-hidden />
            {SECTION_TITLE[section.status]}
            <span className="font-mono text-xs text-muted tabular">{section.rows.length}</span>
          </h2>
          <ul className={GRID}>
            {section.rows.map((row) => (
              <PhotoCard key={row.key} row={row} selected={row.key === selectedKey} checked={checked.has(row.key)} anyChecked={checked.size > 0} onSelect={select} onToggle={toggle} decide={props.decide} />
            ))}
          </ul>
        </section>
      ))}
      {rows.length > shown ? (
        <div className="text-center"><Button size="sm" onClick={showMore}>Afficher plus · {shown}/{rows.length}</Button></div>
      ) : null}
      <p className="text-xs text-muted">{plural(rows.length, "photo")}</p>
    </div>
  );
}

/** The first load of `OccurrenceList`: a section and its cards (two pictures, two lines, two buttons), a bar in place of every word. */
export function OccurrenceListSkeleton() {
  return (
    <div aria-hidden>
      <h2 className="mb-3 border-b border-line pb-2 text-sm"><Bar width="10rem" /></h2>
      <ul className={GRID}>
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <li key={key} className="rounded-xl border border-line p-3">
            <div className="grid grid-cols-2 gap-2"><Skeleton className="aspect-[4/3] rounded-lg" /><Skeleton className="aspect-[4/3] rounded-lg" /></div>
            <p className="mt-3 text-sm"><Bar width="60%" /></p>
            <div className="mt-3 flex items-center justify-between gap-2"><span className="w-1/3 text-xs"><Bar /></span><Skeleton className="h-8 w-40 rounded-lg" /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Picture(props: { src: string }) {
  return (
    <span className="block aspect-[4/3] overflow-hidden rounded-lg bg-side">
      {props.src ? <FadeImage src={props.src} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
    </span>
  );
}

/** Your visual beside what was found online, how sure the match is, and the decision one click away. A click on the pictures opens the comparison. */
function PhotoCard(props: { row: Row; selected: boolean; checked: boolean; anyChecked: boolean; onSelect: (key: string) => void; onToggle: (key: string) => void; decide: ReturnType<typeof useDecide> }) {
  const { row, decide } = props;
  const { decision } = row.hit;
  const open = row.hit.decision === null;
  return (
    <li
      className={cx(
        "group relative flex flex-col gap-3 rounded-xl border p-3 transition-colors duration-(--motion-fast)",
        props.selected || props.checked ? "border-line-strong bg-selected" : "border-line hover:bg-sunk",
        decision === "ecarte" && "opacity-55",
      )}
    >
      <button data-key={row.key} type="button" aria-label={`Comparer ${row.group.filename}`} aria-current={props.selected ? "true" : undefined} onClick={() => props.onSelect(row.key)} className="grid grid-cols-2 gap-2 text-left">
        <Picture src={row.group.ref_thumb} />
        <Picture src={row.hit.site_thumb} />
      </button>
      <input
        type="checkbox"
        aria-label={`Sélectionner ${row.group.filename}`}
        checked={props.checked}
        onChange={() => props.onToggle(row.key)}
        className={cx("absolute top-5 left-5 h-5 w-5 accent-ink transition-opacity duration-(--motion-base) focus-visible:opacity-100 group-hover:opacity-100", props.anyChecked ? "opacity-100" : "opacity-0 pointer-coarse:opacity-100")}
      />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium" title={row.group.filename}>{row.group.filename}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusBadge status={row.group.status} label={rightsText(row.group.status, row.group.days_left)} />
          {row.others.length ? <span className="text-xs text-muted">+{plural(row.others.length, "autre référence", "autres références")}</span> : null}
        </p>
      </div>
      <div className="mt-auto flex items-center justify-between gap-2">
        <ConfidenceBadge confidence={row.hit.confidence} />
        {open ? (
          <span className="flex gap-1.5">
            <Button size="sm" variant="primary" onClick={() => decide(row, "retenu")}>Confirmer</Button>
            <Button size="sm" onClick={() => decide(row, "ecarte")}>Faux positif</Button>
          </span>
        ) : (
          <span className="flex items-center gap-2">
            <DecisionBadge decision={decision} />
            <Button size="sm" variant="ghost" onClick={() => decide(row, "")}>Annuler</Button>
          </span>
        )}
      </div>
    </li>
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
