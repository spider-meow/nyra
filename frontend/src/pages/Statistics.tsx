import { LoadError, RefreshFailed, Refreshing, Swap } from "../components/busy";
import { useState } from "react";
import {
  CountList,
  HistoryChart,
  JobsTable,
  MetricTabs,
  PhasesChart,
  Section,
  Table,
  crawlRunHead,
  crawlRunRows,
  httpLabel,
  type HistoryMetric,
} from "../components/insights";
import { EmptyState, PageHeader } from "../components/ui";
import { num } from "../lib/format";
import { useOrg } from "../lib/org";
import { useInsights } from "../lib/queries";
import { AnatomySection, DecisionsAndLibrary, FormatsSection, LastCrawlSection, StatisticsSkeleton, StatisticsStats } from "./StatisticsSections";

/** /o/:slug/b/:brand/statistics — how the organization's site and pipeline behave, for its admins. */
export function Statistics() {
  const { admin } = useOrg();
  if (!admin) return <EmptyState title="Réservé aux administrateurs" body="Les statistiques détaillées sont visibles par les administrateurs de l'organisation." />;
  return <StatisticsContent />;
}

function StatisticsContent() {
  const insights = useInsights();
  const [metric, setMetric] = useState<HistoryMetric>("duration_seconds");

  // A failed background refresh keeps the data already on screen, with a notice above it; the full error shows only when there is none.
  return (
    <>
      <PageHeader title="Statistiques" />
      {!insights.isLoading && !insights.data ? (
        <LoadError title="Impossible de charger les statistiques" error={insights.error} onRetry={() => void insights.refetch()} retrying={insights.isFetching} />
      ) : (
        <Swap loading={insights.isLoading} skeleton={<StatisticsSkeleton />}>
          {() => (insights.data ? <StatisticsBody insights={insights} metric={metric} setMetric={setMetric} /> : null)}
        </Swap>
      )}
    </>
  );
}

function StatisticsBody(props: { insights: ReturnType<typeof useInsights>; metric: HistoryMetric; setMetric: (metric: HistoryMetric) => void }) {
  const { insights, metric, setMetric } = props;
  if (!insights.data) return null;
  const { site, formats, library, crawls, jobs, compare, matching } = insights.data;
  const { summary, last, history } = crawls;

  return (
    <Refreshing active={insights.isFetching}>
      {insights.error ? <RefreshFailed error={insights.error} onRetry={() => void insights.refetch()} retrying={insights.isFetching} /> : null}
      <StatisticsStats insights={insights.data} />

      <Section className="mt-6" title="Historique des lectures" aside={<MetricTabs value={metric} onChange={setMetric} />}>
        <HistoryChart runs={history} metric={metric} />
      </Section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Où passe le temps" info={`Cumul sur les ${num(summary.finished)} dernière(s) lecture(s). Les pages sont lues en parallèle : le cumul dépasse la durée réelle.`}>
          <PhasesChart phases={summary.phases_seconds} />
        </Section>
        <LastCrawlSection last={last} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <FormatsSection formats={formats} />
        <AnatomySection site={site} />
        <Section title="Réponses HTTP des pages">
          <CountList counts={summary.http_statuses} label={httpLabel} />
        </Section>
      </div>

      <DecisionsAndLibrary matching={matching} compare={compare} library={library} />

      <Section className="mt-4" title="Tâches">
        <JobsTable jobs={jobs} />
      </Section>

      <Section className="mt-4" title="Toutes les lectures">
        <Table head={crawlRunHead} rows={crawlRunRows(history)} empty="Pas encore de lecture." />
      </Section>
    </Refreshing>
  );
}
