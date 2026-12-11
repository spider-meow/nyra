import { Swap } from "../../components/busy";
import { useQuery } from "@tanstack/react-query";
import { SettingsBlock, SettingsRow } from "../../components/SettingsBlock";
import { usageText, UsageBar, usageTone } from "../../components/UsageLines";
import { cx, EmptyState, SettingsSkeleton } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { useOrg } from "../../lib/org";
import type { OrgUsage, UsageItem } from "../../types";

const RESET: Record<string, string> = { pages: "Le compteur repart à zéro au début de chaque mois.", emails: "Le compteur repart à zéro chaque jour." };
const LEVEL: Record<UsageItem["level"], string> = { ok: "", warning: "80 % de la limite ou plus est utilisé.", reached: "Limite atteinte : contactez l'équipe Nyra pour la relever." };

function hint(item: UsageItem): string | undefined {
  return [LEVEL[item.level], RESET[item.key]].filter(Boolean).join(" ") || undefined;
}

/** Réglages > Usage — what the organization has used this month against its limits (set by the Nyra team). */
export function Usage() {
  const { org, orgApiPath } = useOrg();
  const usage = useQuery({ queryKey: ["usage", org.org_id], queryFn: () => api.get<OrgUsage>(orgApiPath("/usage")) });
  if (!usage.isLoading && !usage.data) return <EmptyState title="Usage indisponible" body={errorMessage(usage.error)} />;
  return <Swap loading={usage.isLoading} skeleton={<SettingsSkeleton groups={[4]} />}>{() => {
  if (!usage.data) return null;
  return (
    <SettingsBlock title="Usage et limites" description="Ce que votre organisation a utilisé, sur l'ensemble de ses marques. Une lecture qui atteindrait la limite du mois s'arrête avant la fin ; au-delà, ajouter est refusé jusqu'au mois suivant ou jusqu'à une nouvelle limite.">
      {usage.data.items.map((item) => (
        <SettingsRow key={item.key} label={item.label} hint={hint(item)}>
          <span className={cx("text-sm tabular", usageTone(item))}>{usageText(item)}</span>
          <UsageBar item={item} />
        </SettingsRow>
      ))}
    </SettingsBlock>
  );
  }}</Swap>;
}
