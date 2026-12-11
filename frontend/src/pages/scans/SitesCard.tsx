import { useEffect, useRef, useState, type FormEvent } from "react";
import { Swap } from "../../components/busy";
import { useConfirm, useToast } from "../../components/feedback";
import { Icon } from "../../components/icons";
import { Bar, Button, Card, cx, FieldLabel, Input, Skeleton } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { formatDateTime, hostOf, plural } from "../../lib/format";
import { useOrg } from "../../lib/org";
import { useJobs, useScans, useSiteMutations, type useSites } from "../../lib/queries";
import type { Site } from "../../types";

/** The brand's addresses, each one tickable for the next read, and the form that adds one. */
export function SitesCard(props: {
  sites: ReturnType<typeof useSites>;
  skipped: Set<string>;
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
}) {
  const { admin } = useOrg();
  const { sites } = props;
  const state = useSiteStates();
  const [adding, setAdding] = useState(false);
  const list = sites.data?.sites ?? [];
  const selectable = admin && list.length > 1;
  const ticked = list.length - props.skipped.size;
  // With no address at all, the form is the whole page: no button to find first.
  const formOpen = admin && (adding || (!sites.isLoading && !sites.error && list.length === 0));
  return (
    <Card className="mb-6" padded={false} tone="quiet">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
        <h2 className="text-sm font-medium">Adresses</h2>
        <div className="flex items-center gap-4 text-sm">
          {selectable ? (
            <>
              <span className="text-muted">{ticked} sur {list.length} à lire</span>
              <button type="button" className="text-ink-soft hover:text-ink hover:underline" onClick={() => props.onToggleAll(ticked < list.length)}>
                {ticked < list.length ? "Tout cocher" : "Tout décocher"}
              </button>
            </>
          ) : null}
          {admin && !formOpen ? <Button size="sm" onClick={() => setAdding(true)}>Ajouter une adresse</Button> : null}
        </div>
      </div>
      <Swap
        loading={sites.isLoading}
        skeleton={
          <ul className="divide-y divide-line border-t border-line" aria-busy="true" aria-hidden>
            {[0, 1].map((key) => (
              <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
                {selectable ? <Skeleton className="h-4 w-4 rounded-sm" /> : null}
                <div className="min-w-0 flex-1"><p className="font-medium"><Bar width="40%" /></p><p className="text-[13px]"><Bar width="25%" /></p></div>
                <Skeleton className="h-8 w-24 rounded-lg" />
              </li>
            ))}
          </ul>
        }
      >
        {() => sites.error ? (
        <p className="border-t border-line px-5 py-4 text-sm text-expired">{errorMessage(sites.error)}</p>
      ) : list.length ? (
        <ul className="divide-y divide-line border-t border-line">
          {list.map((site) => (
            <SiteRow key={site.id} site={site} state={state(site)} selectable={selectable} selected={!props.skipped.has(site.id)} onSelect={(on) => props.onToggle(site.id, on)} />
          ))}
        </ul>
      ) : (
        <p className="border-t border-line px-5 py-4 text-sm text-muted">
          {admin ? "Aucune adresse pour l'instant. Ajoutez la première ci-dessous." : "Aucune adresse pour l'instant. Un administrateur doit en ajouter une."}
        </p>
      )}
      </Swap>
      {formOpen ? <AddSite onDone={list.length ? () => setAdding(false) : undefined} /> : null}
    </Card>
  );
}

type SiteState = "reading" | "queued" | "waiting" | "error" | "never" | "ok";

const STATE_PILL: Record<SiteState, { label: string; tone: string; dot: string }> = {
  reading: { label: "En cours", tone: "text-soon", dot: "bg-soon" },
  queued: { label: "En attente", tone: "text-unknown", dot: "bg-unknown" },
  waiting: { label: "En attente", tone: "text-unknown", dot: "bg-unknown" },
  error: { label: "Dernière lecture en échec", tone: "text-expired", dot: "bg-expired" },
  never: { label: "Jamais lue", tone: "text-unknown", dot: "bg-unknown" },
  ok: { label: "Lue", tone: "text-ok", dot: "bg-ok" },
};

/** Where each address stands: being read, waiting, failed last time, never read, or read. */
function useSiteStates(): (site: Site) => SiteState {
  const jobs = useJobs();
  const scans = useScans();
  const crawls = (jobs.data?.active ?? []).filter((job) => job.kind === "crawl");
  const newest = new Map<string, { at: string; status: string }>();
  for (const scan of scans.data?.scans ?? []) {
    if ((newest.get(scan.site_id)?.at ?? "") < scan.started_at) newest.set(scan.site_id, { at: scan.started_at, status: scan.status });
  }
  return (site) => {
    // A read started without addresses covers them all.
    const job = crawls.find((item) => {
      const ids = (item.params.site_ids as string[] | undefined) ?? [];
      return ids.length === 0 || ids.includes(site.id);
    });
    if (job) return job.status === "running" ? "reading" : job.waiting_for_capacity ? "waiting" : "queued";
    if (newest.get(site.id)?.status === "error") return "error";
    return site.last_crawled_at ? "ok" : "never";
  };
}

/** The row's actions behind one button: rare ones stay out of the way. */
function RowMenu(props: { onEdit: () => void; onRemove: () => void; busy: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => ref.current?.removeAttribute("open");
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) ref.current?.removeAttribute("open");
    };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, []);
  const item = "block w-full px-3 py-2 text-left text-sm hover:bg-sunk";
  return (
    <details ref={ref} className="relative" onKeyDown={(event) => event.key === "Escape" && close()}>
      <summary
        aria-label="Actions de l'adresse"
        className="grid size-8 cursor-pointer list-none place-items-center rounded-md text-muted hover:bg-sunk hover:text-ink [&::-webkit-details-marker]:hidden"
      >
        <Icon name="more" size={18} strokeWidth={2.4} />
      </summary>
      <div className="absolute right-0 z-10 mt-1 w-48 overflow-hidden rounded-lg border border-line-strong bg-paper py-1 shadow-lg">
        <button type="button" className={item} onClick={() => { close(); props.onEdit(); }}>Modifier l'adresse</button>
        <button type="button" disabled={props.busy} className={cx(item, "text-expired")} onClick={() => { close(); props.onRemove(); }}>Retirer l'adresse</button>
      </div>
    </details>
  );
}

function useSiteRemoval(site: Site, remove: ReturnType<typeof useSiteMutations>["remove"]) {
  const confirm = useConfirm();
  const toast = useToast();

  async function del() {
    const ok = await confirm({
      title: "Retirer cette adresse ?",
      body: (
        <>
          <p>Les pages lues sur {site.url}, les images trouvées et leurs correspondances seront effacées. La bibliothèque n'est pas touchée.</p>
          <p className="mt-2 font-medium">Cette action est définitive.</p>
        </>
      ),
      confirm: "Retirer",
      danger: true,
    });
    if (!ok) return;
    const pending = toast.loading("Retrait de l'adresse…", site.url);
    remove.mutate(site.id, {
      onSuccess: () => toast.update(pending, { tone: "success", message: "Adresse retirée", description: site.url }),
      onError: (error) => toast.update(pending, { tone: "error", message: "L'adresse n'a pas été retirée", description: errorMessage(error) }),
    });
  }

  return del;
}

/** The path an address is limited to ("/en-us/"), or "" when it reads the whole domain. */
function scopePath(url: string): string {
  const path = new URL(url).pathname.replace(/\/+/g, "/");
  return path === "/" ? "" : path;
}

function SiteRow(props: { site: Site; state: SiteState; selectable: boolean; selected: boolean; onSelect: (on: boolean) => void }) {
  const { site } = props;
  const { admin } = useOrg();
  const { update, remove } = useSiteMutations();
  const del = useSiteRemoval(site, remove);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(site.url);
  const [label, setLabel] = useState(site.label);

  function cancel() {
    setUrl(site.url);
    setLabel(site.label);
    setEditing(false);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    update.mutate(
      { id: site.id, url, label },
      {
        onSuccess: ({ warning }) => {
          setEditing(false);
          toast.show(warning ? { tone: "info", message: "Adresse enregistrée", description: warning, duration: 10000 } : { tone: "success", message: "Adresse enregistrée", duration: 2500 });
        },
        onError: (error) => toast.show({ tone: "error", message: "L'adresse n'a pas été enregistrée", description: errorMessage(error) }),
      },
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
      {props.selectable ? (
        <input type="checkbox" aria-label={`Lire ${site.url}`} className="h-4 w-4 accent-ink" checked={props.selected} onChange={(event) => props.onSelect(event.target.checked)} />
      ) : null}
      <div className="min-w-0 flex-1">
        {editing ? (
          <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px_auto] sm:items-end" onSubmit={save}>
            <div>
              <FieldLabel htmlFor={`site-url-${site.id}`}>Adresse</FieldLabel>
              <Input id={`site-url-${site.id}`} autoFocus type="url" required value={url} onChange={(event) => setUrl(event.target.value)} />
            </div>
            <div>
              <FieldLabel htmlFor={`site-label-${site.id}`} hint="facultatif">Libellé</FieldLabel>
              <Input id={`site-label-${site.id}`} maxLength={60} placeholder="FR, US, INT…" value={label} onChange={(event) => setLabel(event.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" type="submit" variant="primary" loading={update.isPending} disabled={!url.trim()}>Enregistrer</Button>
              <Button size="sm" variant="ghost" onClick={cancel}>Annuler</Button>
            </div>
            {url.trim() !== site.url ? <p className="text-xs text-muted sm:col-span-3">Les pages et images déjà lues sont gardées. La prochaine lecture part de la nouvelle adresse.</p> : null}
          </form>
        ) : (
          <>
            <p className="truncate font-medium">{site.label || hostOf(site.url)}</p>
            <p className="truncate text-xs text-muted">
              <a href={site.url} target="_blank" rel="noreferrer noopener" className="hover:underline">{site.url}</a>
            </p>
            {scopePath(site.url) ? <p className="text-xs text-muted">Limitée à {scopePath(site.url)}</p> : null}
          </>
        )}
      </div>
      {site.last_crawled_at ? (
        <p className="hidden text-right text-xs text-muted sm:block">
          {plural(site.images, "image")}
          <span className="block">{formatDateTime(site.last_crawled_at)}</span>
        </p>
      ) : null}
      <span className={cx("inline-flex items-center gap-2 text-[13px] whitespace-nowrap", STATE_PILL[props.state].tone)}>
        <span className={cx("h-1.5 w-1.5 rounded-full", STATE_PILL[props.state].dot)} aria-hidden />
        {STATE_PILL[props.state].label}
      </span>
      {admin && !editing ? <RowMenu busy={remove.isPending} onEdit={() => setEditing(true)} onRemove={() => void del()} /> : null}
    </li>
  );
}

function AddSite(props: { onDone?: () => void }) {
  const { add } = useSiteMutations();
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    add.mutate(
      { url, label },
      {
        onSuccess: ({ site, warning }) => {
          setUrl("");
          setLabel("");
          props.onDone?.();
          toast.show(
            warning
              ? { tone: "info", message: "Adresse ajoutée", description: warning, duration: 10000 }
              : { tone: "success", message: "Adresse ajoutée", description: `${site.url} peut être lue dès maintenant.` },
          );
        },
        onError: (error) => toast.show({ tone: "error", message: "L'adresse n'a pas été ajoutée", description: errorMessage(error) }),
      },
    );
  }

  return (
    <form className="grid gap-3 border-t border-line bg-sunk px-5 py-4 sm:grid-cols-[minmax(0,1fr)_140px_auto] sm:items-end" onSubmit={submit}>
      <div>
        <FieldLabel htmlFor="site-url">Nouvelle adresse</FieldLabel>
        <Input id="site-url" autoFocus type="url" required placeholder="https://www.exemple.com/fr" value={url} onChange={(event) => setUrl(event.target.value)} />
      </div>
      <div>
        <FieldLabel htmlFor="site-label" hint="facultatif">Libellé</FieldLabel>
        <Input id="site-label" maxLength={60} placeholder="FR, US, INT…" value={label} onChange={(event) => setLabel(event.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={add.isPending} disabled={!url.trim()}>Ajouter</Button>
        {props.onDone ? <Button variant="ghost" onClick={props.onDone}>Annuler</Button> : null}
      </div>
    </form>
  );
}
