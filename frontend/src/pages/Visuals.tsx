import { LoadError, RefreshFailed, Refreshing, Swap } from "../components/busy";
import { useState } from "react";
import { Link } from "react-router";
import { OrgHoldNotice, holdProps } from "../components/OrgHold";
import { Bar, Button, EmptyState, PageHeader, Segmented, Skeleton, StatusBadge, Thumb } from "../components/ui";
import { InfoTip } from "../components/SettingsBlock";
import { useConfirm, useToast } from "../components/feedback";
import { errorMessage } from "../lib/api";
import { daysText, hostOf, plural } from "../lib/format";
import { useOrg } from "../lib/org";
import { useUnconfirmVisual, useVisuals, type VisualItem } from "../lib/presence";
import { SuspectReadNotice, useFullRead } from "./review/Removal";

type Tab = "todo" | "done" | "all";

/** Soonest expiry first; no expiry last. */
const byUrgency = (a: VisualItem, b: VisualItem) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity) || a.filename.localeCompare(b.filename);

/** The visuals to replace: one line each, soonest expiry first, with how many pages still show it. */
export function Visuals() {
  const { platformAdmin } = useOrg();
  const visuals = useVisuals();
  const read = useFullRead();
  const [tab, setTab] = useState<Tab>("todo");
  const [editing, setEditing] = useState(false);
  const sendBack = useSendBack();

  const header = (
    <PageHeader
      title="Visuels à remplacer"
      actions={platformAdmin ? (
        <>
          <Button variant={editing ? "primary" : "secondary"} aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Terminer" : "Retirer des visuels"}</Button>
          <Button variant="primary" loading={read.busy} disabled={Boolean(read.hold)} {...holdProps(read.hold)} onClick={read.read}>Relire les sites</Button>
        </>
      ) : undefined}
    />
  );
  if (!visuals.isLoading && !visuals.data) return <LoadError title="Visuels indisponibles" error={visuals.error} onRetry={() => void visuals.refetch()} retrying={visuals.isFetching} />;
  return (
    <Refreshing active={visuals.isFetching && !visuals.isLoading}>
      {visuals.error && visuals.data ? <RefreshFailed error={visuals.error} onRetry={() => void visuals.refetch()} retrying={visuals.isFetching} /> : null}
      {header}
      <Swap loading={visuals.isLoading} skeleton={<VisualsSkeleton />}>{() => <VisualsBody data={visuals.data!} read={read} tab={tab} setTab={setTab} editing={editing} sendBack={sendBack} />}</Swap>
    </Refreshing>
  );
}

type VisualsData = NonNullable<ReturnType<typeof useVisuals>["data"]>;

function VisualsBody(props: { data: VisualsData; read: ReturnType<typeof useFullRead>; tab: Tab; setTab: (tab: Tab) => void; editing: boolean; sendBack: (item: VisualItem) => void }) {
  const { platformAdmin, link } = useOrg();
  const { data, read, tab, setTab, editing, sendBack } = props;
  const all = [...data.visuals].sort(byUrgency);
  const todo = all.filter((item) => !item.replaced);
  const shown = tab === "todo" ? todo : tab === "done" ? all.filter((item) => item.replaced) : all;
  return (
    <>
      {platformAdmin && read.hold ? <div className="mb-4"><OrgHoldNotice hold={read.hold} /></div> : null}
      {data.suspect_sites.map((site) => <SuspectReadNotice key={site.site_id} site={site.label || hostOf(site.site_url)} reason={site.reason} />)}
      <div className="mb-4 flex items-center gap-2">
        <Segmented<Tab>
          label="Visuels"
          value={tab}
          onChange={setTab}
          options={[
            { value: "todo", label: `À remplacer · ${todo.length}` },
            { value: "done", label: `Remplacés · ${all.length - todo.length}` },
            { value: "all", label: `Tous · ${all.length}` },
          ]}
        />
        <InfoTip>Les visuels dont une correspondance a été confirmée dans « À traiter ». Les pages comptées sont celles de toutes ses photos non écartées. Un visuel est remplacé quand toutes ses pages ont été relues et qu'aucune ne le montre plus. Une page qui redirige ailleurs n'est pas comptée.</InfoTip>
      </div>
      {shown.length ? (
        <ul className="divide-y divide-line border-y border-line">
          {shown.map((item) => <VisualRow key={item.reference_id} item={item} concluded={Boolean(data.redirects_concluded)} to={`${link("visuals")}/${item.reference_id}`} onSendBack={platformAdmin && editing ? () => sendBack(item) : undefined} />)}
        </ul>
      ) : (
        <EmptyState
          title={tab === "done" ? "Aucun visuel remplacé pour l'instant" : "Aucun visuel à remplacer"}
          body="Confirmez des correspondances dans « À traiter » : les visuels concernés apparaissent ici."
          action={<Link className="text-sm font-medium underline underline-offset-2" to={`${link("review")}?window=3650`}>Aller à « À traiter »</Link>}
        />
      )}
    </>
  );
}

/** Takes a visual off the list, once asked (the Nyra team only): its photos are undecided again, back in « À traiter ». */
function useSendBack() {
  const confirm = useConfirm();
  const toast = useToast();
  const unconfirm = useUnconfirmVisual();
  return async (item: VisualItem) => {
    const ok = await confirm({
      title: "Renvoyer dans « À traiter » ?",
      body: <p>« {item.filename} » sort des visuels à remplacer : ses photos confirmées redeviennent à décider dans « À traiter ». Les faux positifs restent écartés.</p>,
      confirm: "Renvoyer",
      danger: true,
    });
    if (!ok) return;
    unconfirm.mutate(item.reference_id, {
      onSuccess: () => toast.show({ tone: "success", message: "Visuel renvoyé dans « À traiter »" }),
      onError: (error) => toast.show({ tone: "error", message: "Le visuel n'a pas été renvoyé", description: errorMessage(error) }),
    });
  };
}

/** What a visual's line says: the pages still showing it, and the ones not read again (never counted as gone). */
function figures(item: VisualItem): [string, string] {
  const pages = (count: number) => `${count.toLocaleString("fr-FR")} page${count > 1 ? "s" : ""}`;
  const marked = item.marked ? ` · ${plural(item.marked, "marquée remplacée", "marquées remplacées")}` : "";
  if (item.replaced) return ["Remplacé", `${pages(item.pages)} relues${marked}`];
  if (item.still) return [pages(item.still), (item.unknown ? `encore en ligne · ${item.unknown.toLocaleString("fr-FR")} à relire` : `encore en ligne sur ${item.pages.toLocaleString("fr-FR")}`) + marked];
  return item.unknown === item.pages ? ["Pas encore mesuré", `à relire${marked}`] : ["0 page confirmée", `${item.unknown.toLocaleString("fr-FR")} à relire${marked}`];
}

/** The pages sent elsewhere that nothing concluded: said on the line, apart from the pages counted (they cannot be read again to settle, so they never keep a visual from being replaced). With the rule on, a person can still validate one sent to the home page or a parent page. */
function redirectNote(item: VisualItem, concluded: boolean): string {
  const home = item.redirected?.home ?? 0;
  const other = Object.entries(item.redirected ?? {}).reduce((sum, [kind, count]) => sum + (kind === "home" ? 0 : count), 0);
  const parts = [
    home ? `${plural(home, "page renvoyée vers l'accueil", "pages renvoyées vers l'accueil")} : hors décompte${concluded ? ", à valider sur la page du visuel" : ""}` : "",
    other ? `${plural(other, "page renvoyée ailleurs", "pages renvoyées ailleurs")} : hors décompte` : "",
  ];
  return parts.filter(Boolean).join(" · ");
}

/** The first load: the tabs and five rows, each as the real row (thumbnail, name and badge, figures and gauge), a bar in place of every word. */
function VisualsSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-4 h-[42px] w-72 rounded-lg" />
      <ul className="divide-y divide-line border-y border-line">
        {[0, 1, 2, 3, 4].map((key) => (
          <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <Skeleton className="h-[46px] w-[46px] shrink-0 rounded-md" />
            <span className="min-w-0 flex-1 basis-40">
              <span className="block text-sm"><Bar width="50%" /></span>
              <Skeleton className="mt-1 h-[22px] w-24 rounded-full" />
            </span>
            <span className="flex w-full shrink-0 flex-col items-start gap-1 sm:w-auto sm:items-end">
              <span className="block w-24 text-sm"><Bar /></span>
              <span className="block w-40 text-xs"><Bar /></span>
              <Skeleton className="h-1.5 w-28 rounded-full" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function VisualRow(props: { item: VisualItem; to: string; concluded: boolean; onSendBack?: () => void }) {
  const { item } = props;
  const [title, detail] = figures(item);
  const note = redirectNote(item, props.concluded);
  const share = (count: number) => `${item.pages ? (count / item.pages) * 100 : 0}%`;
  return (
    <li className="flex items-center">
      <Link to={props.to} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-sunk">
        <Thumb src={item.thumb} size={46} />
        <span className="min-w-0 flex-1 basis-40">
          <span className="block text-sm font-medium [overflow-wrap:anywhere] sm:truncate">{item.filename}</span>
          <span className="mt-1 block"><StatusBadge status={item.status} label={daysText(item.days_left)} /></span>
        </span>
        <span className="flex w-full shrink-0 flex-col items-start gap-1 sm:w-auto sm:items-end sm:text-right">
          <span className="text-sm font-semibold tabular">{title}</span>
          <span className="text-xs text-muted">{detail}</span>
          {note ? <span className="text-xs text-soon">{note}</span> : null}
          <span aria-hidden className="flex h-1.5 w-28 overflow-hidden rounded-full bg-sunk">
            <span className="bg-expired" style={{ width: share(item.still) }} />
            <span className="bg-line-strong" style={{ width: share(item.unknown) }} />
          </span>
        </span>
      </Link>
      {props.onSendBack ? <Button variant="danger" size="sm" className="mr-4 shrink-0" onClick={props.onSendBack}>Renvoyer dans « À traiter »</Button> : null}
    </li>
  );
}
