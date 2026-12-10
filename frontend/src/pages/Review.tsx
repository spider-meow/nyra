import { LoadError, RefreshFailed, Refreshing, Swap } from "../components/busy";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CompareView } from "../components/CompareView";
import { Modal } from "../components/feedback";
import { Bar, Card, EmptyState, Kbd, LinkButton, PageHeader, Skeleton } from "../components/ui";
import { plural } from "../lib/format";
import { useOrg } from "../lib/org";
import { useOverview } from "../lib/queries";
import { BulkBar } from "./review/BulkBar";
import { useDecide, useShortcuts } from "./review/decide";
import { ReviewFilters, ReviewTabs } from "./review/Filters";
import { MissingList, OccurrenceList, OccurrenceListSkeleton } from "./review/List";
import { RelatedReferences } from "./review/Related";
import { focusOn, useReviewView, type ReviewView } from "./review/view";

/** The triage of matches: is this photo my visual? */
export function Review() {
  const { link } = useOrg();
  const view = useReviewView();
  const decide = useDecide(view);
  useShortcuts(view, decide);
  const { selected, review, panelOpen, setPanelOpen } = view;
  // Which of the photo's references is being compared: kept for the selected photo only.
  const [focus, setFocus] = useState<{ key: string; reference: string } | null>(null);
  const active = selected ? focusOn(selected, focus?.key === selected.key ? focus.reference : null) : null;
  const compare = selected && active ? (
    <div className="flex flex-col gap-4">
      <RelatedReferences pairs={[selected, ...selected.others]} activeId={active.group.reference_id} onPick={(reference) => setFocus({ key: active.key, reference })} />
      <CompareView group={active.group} hit={active.hit} related={active.others.length} busy={review.isPending} onDecide={(decision, everywhere) => decide(active, decision, everywhere)} />
    </div>
  ) : null;

  return (
    <>
      <PageHeader
        title="À traiter"
        actions={
          <>
            <span className="hidden items-center gap-1.5 text-xs text-muted xl:flex"><Kbd>J</Kbd><Kbd>K</Kbd> naviguer · <Kbd>C</Kbd> confirmer · <Kbd>F</Kbd> faux positif</span>
            <LinkButton to={link("visuals")} variant="primary">Visuels à remplacer →</LinkButton>
          </>
        }
      />
      <ExpiredBanner />
      <ReviewFilters view={view} />
      <ReviewTabs view={view} />
      <Results view={view} compare={compare} />
      <BulkBar view={view} decide={decide} />
      <Modal open={panelOpen && selected !== null} onClose={() => setPanelOpen(false)} title="Comparer" wide>
        {compare}
      </Modal>
    </>
  );
}

/** Expired visuals still online (confirmed or not): one gesture to the list to replace (nothing when there are none). */
function ExpiredBanner() {
  const { link } = useOrg();
  const count = useOverview().data?.dashboard.expired_online ?? 0;
  if (!count) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line px-4 py-3">
      <p className="min-w-0 flex-1 text-[13.5px]">
        <strong className="font-medium text-expired">{plural(count, "visuel expiré")}</strong> {count > 1 ? "sont" : "est"} encore en ligne sur vos sites.
      </p>
      <LinkButton to={link("visuals")} variant="primary" size="sm">Voir les visuels à remplacer →</LinkButton>
    </div>
  );
}

/** The first load: the list as it will be (`OccurrenceList`) and, on a large screen, the room of the comparison. */
function ResultsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)]" aria-busy="true">
      <OccurrenceListSkeleton />
      <div className="hidden self-start rounded-xl border border-line bg-paper p-5 lg:block" aria-hidden>
        <h2 className="text-lg"><Bar width="45%" /></h2>
        <p className="mt-1 text-sm"><Bar width="70%" /></p>
        <Skeleton className="mt-4 h-9 w-48 rounded-lg" />
        <div className="mt-4 grid grid-cols-2 gap-3"><Skeleton className="aspect-square" /><Skeleton className="aspect-square" /></div>
        <Skeleton className="mt-4 h-20" />
      </div>
    </div>
  );
}

/** The three states of the list (first load, refresh with the rows on screen, failure), then what it shows. */
function Results(props: { view: ReviewView; compare: ReactNode }) {
  const { matches } = props.view;
  if (matches.error && !matches.data) return <LoadError title="Impossible de charger les correspondances" error={matches.error} onRetry={() => void matches.refetch()} retrying={matches.isFetching} />;
  return (
    <Swap loading={matches.isLoading} skeleton={<ResultsSkeleton />}>
      {() => (
        <Refreshing active={matches.isFetching}>
          {matches.error ? <RefreshFailed error={matches.error} onRetry={() => void matches.refetch()} retrying={matches.isFetching} /> : null}
          <ResultsBody {...props} />
        </Refreshing>
      )}
    </Swap>
  );
}

/** The missing list, the empty states, or the occurrences beside the comparison panel. */
function ResultsBody(props: { view: ReviewView; compare: ReactNode }) {
  const { link, platformAdmin } = useOrg();
  const { tab, missing, rows, counts } = props.view;
  const noMatches = counts.found + counts.verify === 0;
  if (tab === "missing") return <MissingList items={missing} />;
  if (!rows.length) {
    return (
      <EmptyState
        title={noMatches ? "Aucune correspondance pour l'instant" : "Rien ne correspond à ces filtres"}
        body={noMatches ? (platformAdmin ? "Lancez une lecture du site pour comparer la bibliothèque à ce qui est en ligne." : "La bibliothèque sera comparée à ce qui est en ligne dès qu'une lecture des sites aura eu lieu.") : "Élargissez l'échéance ou choisissez « Toutes » les décisions."}
        action={noMatches && platformAdmin ? <LinkButton to={link("scans")} variant="primary">Lire le site</LinkButton> : undefined}
      />
    );
  }
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)]">
      <OccurrenceList view={props.view} />
      <div className="hidden lg:block">
        <StickyPanel>
          <Card>{props.compare ?? <p className="text-sm text-muted">Sélectionnez une occurrence.</p>}</Card>
        </StickyPanel>
      </div>
    </div>
  );
}

/** Sticks below the top of the screen and scrolls on its own, as tall as the screen left under it: before the page
 * has scrolled it starts lower than the top, and a fixed height would push its end off screen. */
function StickyPanel(props: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      if (ref.current) ref.current.style.maxHeight = `${Math.max(240, window.innerHeight - Math.max(ref.current.getBoundingClientRect().top, 24) - 24)}px`;
    };
    fit();
    window.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, []);
  return <div ref={ref} className="sticky top-6 overflow-y-auto overscroll-contain [scrollbar-width:none]">{props.children}</div>;
}
