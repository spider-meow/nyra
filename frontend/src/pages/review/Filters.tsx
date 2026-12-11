import { MultiDropdown, Select } from "../../components/Dropdown";
import { SearchField, Segmented, cx } from "../../components/ui";
import { LitMark, useLit } from "../../lib/lit";
import { WINDOWS, decisionFilters, type ReviewView } from "./view";

/** Window, country (when the sites are labeled) and search, with the decision as three tabs on the right: the status is the sections of the grid. */
export function ReviewFilters(props: { view: ReviewView }) {
  const { withinDays, decisionFilter, countries, selectedCountries, setCountries, query, setQuery, setParam } = props.view;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <div className="w-full sm:w-64">
        <Select id="window" aria-label="Échéance" value={String(withinDays)} onChange={(event) => setParam("window", event.target.value)}>
          {!WINDOWS.includes(withinDays) ? <option value={withinDays}>Expirés ou sous {withinDays} jours</option> : null}
          {WINDOWS.slice(0, -1).map((days) => <option key={days} value={days}>Expirés ou sous {days} jours</option>)}
          <option value="3650">Toutes les échéances</option>
        </Select>
      </div>
      {countries.length || selectedCountries.length ? (
        <div className="w-full sm:w-48">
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
      <SearchField id="search" placeholder="Nom de fichier" className="w-full sm:w-56" value={query} onChange={setQuery} />
      <div className="sm:ml-auto">
        <Segmented label="Décision" value={decisionFilter} onChange={(value) => setParam("decision", value)} options={decisionFilters} />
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
