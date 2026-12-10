import { MultiDropdown, Select } from "../../components/Dropdown";
import { FieldLabel, SearchField, cx } from "../../components/ui";
import { LitMark, useLit } from "../../lib/lit";
import { WINDOWS, decisionFilters, type ReviewView } from "./view";

/** Window, status, decision and search, then the countries (when the sites are labeled). */
export function ReviewFilters(props: { view: ReviewView }) {
  const { withinDays, statusFilter, decisionFilter, countries, selectedCountries, setCountries, query, setQuery, setParam } = props.view;
  return (
    <div className={cx("mb-4 grid gap-3 sm:grid-cols-2", countries.length || selectedCountries.length ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
      <div>
        <FieldLabel htmlFor="window">Échéance</FieldLabel>
        <Select id="window" value={String(withinDays)} onChange={(event) => setParam("window", event.target.value)}>
          {!WINDOWS.includes(withinDays) ? <option value={withinDays}>Expirés ou sous {withinDays} jours</option> : null}
          {WINDOWS.slice(0, -1).map((days) => <option key={days} value={days}>Expirés ou sous {days} jours</option>)}
          <option value="3650">Toutes les échéances</option>
        </Select>
      </div>
      <div>
        <FieldLabel htmlFor="status">Statut</FieldLabel>
        <Select id="status" value={statusFilter} onChange={(event) => setParam("status", event.target.value === "all" ? null : event.target.value)}>
          <option value="all">Tous</option>
          <option value="expire">Expirés</option>
          <option value="<30j">Sous 30 jours</option>
          <option value="<90j">Sous 90 jours</option>
          <option value="inconnue">Sans échéance</option>
        </Select>
      </div>
      <div>
        <FieldLabel htmlFor="decision">Décision</FieldLabel>
        <Select id="decision" value={decisionFilter} onChange={(event) => setParam("decision", event.target.value)}>
          {decisionFilters.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </Select>
      </div>
      {countries.length || selectedCountries.length ? (
        <div>
          <FieldLabel htmlFor="country">Pays</FieldLabel>
          <MultiDropdown
            id="country"
            allLabel="Tous les pays"
            options={[...new Set([...countries, ...selectedCountries])]}
            selected={selectedCountries}
            onAll={() => setCountries([])}
            onOnly={(value) => setCountries([value])}
            onToggle={(value) => setCountries(selectedCountries.includes(value) ? selectedCountries.filter((item) => item !== value) : [...selectedCountries, value])}
          />
        </div>
      ) : null}
      <div>
        <FieldLabel htmlFor="search">Rechercher</FieldLabel>
        <SearchField id="search" placeholder="Nom de fichier" value={query} onChange={setQuery} />
      </div>
    </div>
  );
}

/** The four categories, with their counts. */
export function ReviewTabs(props: { view: ReviewView }) {
  const { tab, counts, setParam } = props.view;
  const lit = useLit<HTMLDivElement>("[aria-selected=true]", tab);
  return (
    <div ref={lit.root} className="relative mb-6 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none]" role="tablist" aria-label="Catégories">
      <LitMark box={lit.box} armed={lit.armed} fit className="bg-selected shadow-[inset_0_0_0_1px_rgb(26_51_0/0.07)]" />
      {([
        ["found", "Trouvés", counts.found],
        ["verify", "À vérifier", counts.verify],
        ["missing", "Non trouvés", counts.missing],
        ["later", "Échéance plus lointaine", counts.later],
        ["free", "Libre d'usage", counts.free],
      ] as const).map(([value, label, count]) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={tab === value}
          onClick={() => setParam("tab", value === "found" ? null : value)}
          className={cx(
            "relative inline-flex h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 text-sm whitespace-nowrap",
            tab === value ? "text-ink" : "text-ink-soft hover:bg-sunk hover:text-ink",
          )}
        >
          {label} <span className="font-mono text-xs text-muted tabular">{count}</span>
        </button>
      ))}
    </div>
  );
}
