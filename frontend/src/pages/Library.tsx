import { LoadError } from "../components/busy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Present, useToast } from "../components/feedback";
import { Bar, Button, EmptyState, PageHeader, Skeleton } from "../components/ui";
import { useOrg } from "../lib/org";
import { isBoolean, usePersistedState } from "../lib/storage";
import { useAssignments, useLabels } from "../lib/labels";
import { useLibrary, useLibraryThumbs } from "../lib/queries";
import type { LibraryItem } from "../types";
import { readAddress, writeAddress } from "./library/address";
import { EditReference } from "./library/EditReference";
import { ImportCsv } from "./library/ImportCsv";
import { LibraryGrid, PHOTOS, ReferenceCardSkeleton } from "./library/Grid";
import { SelectionBar, useRemoveReferences } from "./library/Selection";
import { CollectionRail, scopeName } from "./library/CollectionRail";
import { LibraryToolbar } from "./library/Toolbar";
import { DropZone, LibraryActions, UploadNotices, useUpload } from "./library/Upload";
import { useLibraryView, type Tab } from "./library/view";

const WITH_RAIL = "lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:items-start lg:gap-8";

/** The first load, in the shape of the page: the side list, the controls, then the first photos (same columns as `LibraryGrid`). */
function LibrarySkeleton() {
  return (
    <div className={WITH_RAIL} aria-busy="true" aria-hidden>
      <div className="mb-5 hidden flex-col gap-2.5 px-2.5 lg:flex">{[0, 1, 2, 3, 4, 5].map((key) => <Bar key={key} width={`${85 - key * 7}%`} />)}</div>
      <div className="min-w-0">
        <div className="mb-5 flex flex-wrap gap-2"><Skeleton className="h-9 w-full rounded-lg sm:w-60 lg:hidden" /><Skeleton className="h-9 w-full rounded-lg sm:w-64" /><Skeleton className="h-9 w-44 rounded-lg" /></div>
        <ul className={PHOTOS}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((key) => <ReferenceCardSkeleton key={key} />)}
        </ul>
      </div>
    </div>
  );
}

/** What stands in for the library while it loads, fails to load, or is empty. */
function LibraryNotice(props: { loading: boolean; error: unknown; admin: boolean; uploading: boolean; onPick: () => void; onRetry: () => void; retrying: boolean }) {
  if (props.loading) return <LibrarySkeleton />;
  if (props.error) return <LoadError title="Impossible de charger la bibliothèque" error={props.error} onRetry={props.onRetry} retrying={props.retrying} />;
  return (
    <EmptyState
      title="Aucun visuel pour l'instant"
      body={props.admin ? "Glissez vos images ici, ou utilisez « Ajouter des visuels ». Vous renseignerez ensuite leur date d'expiration, une par une." : "Un administrateur doit d'abord déposer les visuels à surveiller."}
      action={props.admin ? <Button variant="primary" loading={props.uploading} onClick={props.onPick}>Ajouter des visuels</Button> : undefined}
    />
  );
}

/** The cards ticked. Bulk actions only touch what is on screen: a card hidden by the search, a tag or a status filter is never acted on. */
function usePicked(visible: LibraryItem[]) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const selected = useMemo(() => new Set(visible.filter((item) => picked.has(item.filename)).map((item) => item.filename)), [visible, picked]);
  // A card that leaves the screen also leaves the selection, so it does not come back checked once the filters are cleared.
  if (selected.size !== picked.size) setPicked(selected);
  return { setPicked, selected, clear: () => setPicked(new Set()) };
}

/**
 * The visual whose sheet is open, from the address (`?visual=<id>`, AXE-633): opening one adds an entry to the history (so "Retour" closes it),
 * closing replaces it. A link to a visual or a collection that is gone says so once, and the address is corrected to what is shown.
 */
function useOpenVisual(items: LibraryItem[], ready: boolean, view: { missingScope: boolean; setScope: (scope: "all", replace?: boolean) => void }) {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const told = useRef(new Set<string>()); // once each: a development double render must not say it twice
  const asked = readAddress(params).visual;
  const editing = asked ? items.find((item) => item.id === asked) ?? null : null;
  const closeVisual = useCallback(() => setParams((current) => writeAddress(current, { visual: null }), { replace: true }), [setParams]);
  const missingVisual = ready && asked !== null && !editing;
  const { missingScope, setScope } = view;
  useEffect(() => {
    if (missingVisual && !told.current.has(`visual:${asked}`)) {
      told.current.add(`visual:${asked}`);
      toast.show({ tone: "error", message: "Ce visuel n'existe plus", description: "Il a été supprimé, ou le lien n'est pas celui de cette marque." });
      closeVisual();
    }
  }, [missingVisual, asked, toast, closeVisual]);
  useEffect(() => {
    if (missingScope && !told.current.has("scope")) {
      told.current.add("scope");
      toast.show({ tone: "error", message: "Cette collection n'existe plus", description: "Voici « Tous les visuels »." });
      setScope("all", true);
    }
    if (!missingScope) told.current.delete("scope");
  }, [missingScope, toast, setScope]);
  return { editing, openVisual: (item: LibraryItem) => setParams((current) => writeAddress(current, { visual: item.id })), closeVisual };
}

export function Library() {
  const { admin, platformAdmin } = useOrg();
  const library = useLibrary();
  const items = library.data?.items ?? [];
  const assignments = useAssignments("reference").data?.assignments;
  const labelsOf = useCallback((id: string) => assignments?.[id] ?? [], [assignments]);
  const collections = library.data?.collections ?? [];
  const ready = library.isSuccess;
  const view = useLibraryView(items, collections, labelsOf, ready);
  const { editing, openVisual, closeVisual } = useOpenVisual(items, ready, view);
  const labels = useLabels().data?.labels ?? [];
  const up = useUpload(view.setScope); // after an import, the library shows the collection it went to
  const openFolder = view.scope === "all" || view.scope === "none" ? undefined : view.scope; // dropping in a collection proposes it
  const { setPicked, selected, clear } = usePicked(view.visible);
  const thumbs = useLibraryThumbs(view.visible.slice(0, view.shown).map((item) => item.filename));
  const [importOpen, setImportOpen] = useState(false);
  const [railOpen, setRailOpen] = usePersistedState("library.rail", true, "local", isBoolean);
  const changeTab = (next: Tab) => { view.changeTab(next); clear(); };
  const pickedItems = useMemo(() => items.filter((item) => selected.has(item.filename)), [items, selected]);
  const { removeNames, removing } = useRemoveReferences((names) => {
    setPicked((current) => new Set([...current].filter((name) => !names.includes(name)))); // keep the picks that were not deleted
    closeVisual();
  });

  return (
    <div className="relative">
      <PageHeader title="Bibliothèque" actions={<LibraryActions up={up} onImport={() => setImportOpen(true)} />} />
      <UploadNotices up={up} indexing={platformAdmin && Boolean(library.data?.indexing)} folders={view.folders} current={openFolder} />

      {library.isLoading || library.error || !items.length ? (
        <DropZone up={up} folders={view.folders} current={openFolder}>
          <LibraryNotice loading={library.isLoading} error={library.error} admin={admin} uploading={up.uploader.uploading} onPick={up.pick} onRetry={() => void library.refetch()} retrying={library.isFetching} />
        </DropZone>
      ) : (
        <div className={railOpen ? `enter ${WITH_RAIL}` : "enter"}>
          {railOpen ? <CollectionRail view={view} onFold={() => setRailOpen(false)} /> : null}
          <div className="min-w-0">
            {railOpen ? (
              <h2 className="mb-3 hidden items-baseline gap-2.5 lg:flex">
                <span className="block text-[15px] font-medium lowercase first-letter:uppercase">{scopeName(view)}</span>
                <span className="font-mono text-xs text-muted tabular">{view.visible.length.toLocaleString("fr-FR")} visuels</span>
              </h2>
            ) : null}
            <LibraryToolbar view={view} onTab={changeTab} railOpen={railOpen} onUnfold={() => setRailOpen(true)} />
            {thumbs.failed ? <p role="status" className="mb-3 text-[13px] text-muted">Vignettes indisponibles pour le moment.</p> : null}
            <DropZone up={up} folders={view.folders} current={openFolder}>
              <LibraryGrid view={view} thumbs={thumbs.urls} selected={selected} setSelected={setPicked} onEdit={openVisual} />
            </DropZone>
          </div>
        </div>
      )}

      {admin ? (
        <SelectionBar items={pickedItems} visibleCount={view.visible.length} folders={view.folders} folderCounts={view.folderCounts} labels={labels} onSelectAll={() => setPicked(new Set(view.visible.map((item) => item.filename)))} onClear={clear} removing={removing} onRemove={removeNames} />
      ) : null}

      <Present show={editing !== null}>
        <EditReference item={editing} thumbUrl={editing ? thumbs.urls[editing.filename] : undefined} onClose={closeVisual} onDelete={(item) => void removeNames([item.filename])} />
      </Present>
      <ImportCsv open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
