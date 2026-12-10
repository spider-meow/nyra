import { Link } from "react-router";
import { Num } from "../components/Num";
import { LoadError, RefreshFailed, Refreshing } from "../components/busy";
import { LinkButton, PageHeader, Stat, Stats, linkClass } from "../components/ui";
import { plural } from "../lib/format";
import { useOrg } from "../lib/org";
import { useOverview } from "../lib/queries";
import type { Overview } from "../types";
import { Hero } from "./dashboard/Hero";
import { Start } from "./dashboard/Start";
import { Upcoming } from "./dashboard/Upcoming";

/** What the page shows while the first answer is on its way: the same blocks with zeros, which `data-loading` turns into bars. Nothing moves when the real figures replace them. */
const WAITING = {
  organization: { id: "", name: "", slug: "" },
  brand: { id: "", name: "" },
  role: "admin",
  stats: { reference_images: 0, pages_crawled: 0, site_images: 0, matches: 0, references_pending_index: 0 },
  dashboard: { expired_online: 3, urgent_online: 1, pending_review: 1, pending_expired: 0, pending_urgent: 0, references_online: 0, upcoming: [], unreferenced_online: 1 },
  jobs: { active: [], last: null },
  last_crawl: { site_url: "https://exemple.fr", site_label: null, status: "done", started_at: "2026-01-01T00:00:00Z", finished_at: "2026-01-01T00:00:00Z", pages_visited: 0, images_new: 0 },
  sites: [],
  defaults: { max_pages: 0, max_pages_limit: 0, within_days: 0 },
} as unknown as Overview;

export function Dashboard() {
  const { link, platformAdmin } = useOrg();
  const overview = useOverview();
  const loading = overview.isLoading;

  if (!loading && !overview.data) return <LoadError title="Impossible de charger le tableau de bord" error={overview.error} onRetry={() => void overview.refetch()} retrying={overview.isFetching} />;
  const data = overview.data ?? WAITING;
  const { dashboard, stats, last_crawl: lastCrawl } = data;
  const noLibrary = stats.reference_images === 0;
  const neverCrawled = !lastCrawl;
  if (!loading && (noLibrary || neverCrawled)) return <Start noLibrary={noLibrary} neverCrawled={neverCrawled} />;

  return (
    <Refreshing active={overview.isFetching && !loading}>
      <div data-loading={loading || undefined} aria-busy={loading || undefined}>
        {overview.error && !loading ? <RefreshFailed error={overview.error} onRetry={() => void overview.refetch()} retrying={overview.isFetching} /> : null}
        <PageHeader
          eyebrow={<span className="reveal">{today()}</span>}
          title="Tableau de bord"
          actions={
            <>
              <LinkButton to={link("reports")}>Rapports</LinkButton>
              {platformAdmin ? <LinkButton to={link("scans")} variant="primary">Relire les sites</LinkButton> : null}
            </>
          }
        />
        <div className="flex flex-col gap-12">
          <Hero overview={data} index={1} />
          <Figures dashboard={dashboard} stats={stats} index={2} />
          <Upcoming items={dashboard.upcoming} loading={loading} index={3} />
        </div>
      </div>
    </Refreshing>
  );
}

const todayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });

function today(): string {
  const text = todayFormat.format(new Date());
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The numbers count every deadline, not a window: the links to "À traiter" ask for all of them (window=3650), whatever window was remembered there. */
function Figures(props: { dashboard: Overview["dashboard"]; stats: Overview["stats"]; index: number }) {
  const { link } = useOrg();
  const { dashboard, stats } = props;
  return (
    <section className="enter" style={{ "--i": props.index } as React.CSSProperties}>
      <Stats>
        <Stat
          value={<Num value={dashboard.urgent_online} from={0} />}
          label="expirent sous 30 jours et sont en ligne"
          hint={dashboard.urgent_online ? <Link className={linkClass} to={`${link("review")}?status=%3C30j&window=3650`}>Anticiper</Link> : undefined}
        />
        <Stat
          value={<Num value={dashboard.pending_review} from={0} />}
          label="occurrences attendent une décision"
          hint={dashboard.pending_review ? <Link className={linkClass} to={`${link("review")}?window=3650`}>Les traiter</Link> : "Tout est décidé."}
        />
        <Stat
          value={<Num value={dashboard.unreferenced_online} from={0} />}
          label="images en ligne dont les droits n'ont jamais été vérifiés"
          hint={
            dashboard.unreferenced_online ? (
              <Link className={linkClass} to={link("online-images")}>Les vérifier</Link>
            ) : (
              "Toutes les images en ligne ont des droits vérifiés."
            )
          }
        />
        <Stat value={<Num value={stats.reference_images} from={0} />} label="visuels sous surveillance" hint={`${plural(stats.site_images, "image lue", "images lues")} sur ${plural(stats.pages_crawled, "page")}`} />
      </Stats>
    </section>
  );
}
