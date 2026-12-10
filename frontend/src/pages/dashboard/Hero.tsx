import { Link } from "react-router";
import { Num } from "../../components/Num";
import { Icon } from "../../components/icons";
import { InfoTip } from "../../components/SettingsBlock";
import { LinkButton, cx, linkClass } from "../../components/ui";
import { formatDateTime, hostOf, plural } from "../../lib/format";
import { useOrg } from "../../lib/org";
import type { Overview } from "../../types";

/** The number of expired visuals still online, and what the last reading covered. Without a frame: a sentence, one button, and the last reading beside it. */
export function Hero(props: { overview: Overview; index: number }) {
  const { link } = useOrg();
  const { dashboard, stats, last_crawl: lastCrawl } = props.overview;
  const hero = dashboard.expired_online;
  return (
    <section className="enter flex flex-wrap items-end justify-between gap-x-16 gap-y-10" style={{ "--i": props.index } as React.CSSProperties}>
      <div className="flex min-w-0 flex-[1_1_520px] flex-col gap-6">
        <h2 className="font-display max-w-[640px] text-[40px] leading-[1.15] md:text-[52px] md:leading-[60px]">
          <span className={cx("marker reveal", !hero && "[--marker:var(--color-mint)]")}><Num value={hero} from={0} /></span>{" "}
          <span className="reveal">{hero ? `${hero > 1 ? "visuels expirés sont encore" : "visuel expiré est encore"} en ligne` : "visuel expiré en ligne"}</span>
        </h2>
        {hero ? (
          // The dashboard counts every deadline, so the list it opens does too (window=3650).
          <LinkButton to={`${link("review")}?status=expire&window=3650`} variant="primary" size="lg" className="reveal w-fit">
            Commencer le tri
            <Icon name="arrow" size={16} strokeWidth={1.5} />
          </LinkButton>
        ) : null}
        {dashboard.unreferenced_online ? (
          <p className="reveal max-w-md text-sm leading-[22px] text-ink-soft">
            {hero ? "Par ailleurs, " : "Attention : "}
            <Link className={linkClass} to={link("online-images")}>
              {plural(dashboard.unreferenced_online, "image en ligne n'a", "images en ligne n'ont")} jamais eu ses droits vérifiés
            </Link>
            <InfoTip>Certaines sont peut-être expirées : elles ne sont pas comptées ici tant qu'elles ne sont pas dans la bibliothèque.</InfoTip>
          </p>
        ) : null}
      </div>
      {lastCrawl ? <LastCrawl lastCrawl={lastCrawl} dashboard={dashboard} stats={stats} /> : null}
    </section>
  );
}

function LastCrawl(props: { lastCrawl: NonNullable<Overview["last_crawl"]>; dashboard: Overview["dashboard"]; stats: Overview["stats"] }) {
  const { lastCrawl, dashboard, stats } = props;
  const readAt = lastCrawl.finished_at ?? lastCrawl.started_at;
  return (
    <div className="grid w-full gap-3 border-l border-line pl-6 sm:w-[280px]">
      <div>
        <p className="text-[13px] text-muted">Dernière lecture</p>
        <p className="reveal mt-0.5 w-fit max-w-full truncate font-mono text-[13px]" title={lastCrawl.site_url}>
          {lastCrawl.site_label ? `${lastCrawl.site_label} · ` : ""}{hostOf(lastCrawl.site_url)}
        </p>
        <p className="reveal mt-0.5 w-fit text-[13px] text-ink-soft">{formatDateTime(readAt)}</p>
      </div>
      <dl className="grid gap-2 text-sm">
        <Row label="Visuels trouvés en ligne" value={dashboard.references_online} />
        <Row label="Pages lues" value={stats.pages_crawled} />
        <Row label="Images comparées" value={stats.site_images} />
        {stats.references_pending_index ? <Row label="En cours d'indexation" value={stats.references_pending_index} /> : null}
      </dl>
    </div>
  );
}

function Row(props: { label: string; value: number }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-soft">{props.label}</dt>
      <dd className="reveal"><Num value={props.value} from={0} /></dd>
    </div>
  );
}
