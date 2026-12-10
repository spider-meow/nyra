import { lazy, Suspense, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { Icon, type IconName } from "../components/icons";
import { cx, EmptyState, PageHeader, SettingsSkeleton } from "../components/ui";
import { Swap } from "../components/busy";
import { errorMessage } from "../lib/api";
import { LitMark, useLit } from "../lib/lit";
import { useOrg } from "../lib/org";
import { useSettings } from "../lib/queries";
import type { Settings as SettingsData } from "../types";
import { Account } from "./settings/Account";
import { Audit } from "./settings/Audit";
import { Collections } from "./settings/Collections";
import { DangerZone } from "./settings/DangerZone";
import { Detection } from "./settings/Detection";
import { Exclusions } from "./settings/Exclusions";
import { Indexation } from "./settings/Indexation";
import { Logos } from "./settings/Logos";
import { Packshots } from "./settings/Packshots";
import { Notifications } from "./settings/Notifications";
import { Profile } from "./settings/Profile";
import { Reading } from "./settings/Reading";
import { Schedule } from "./settings/Schedule";
import { Usage } from "./settings/Usage";

/** Its own chunk: the team page carries the avatars, and the page of settings is close to its size budget. */
const Team = lazy(() => import("./settings/Team").then((module) => ({ default: module.Team })));

/** What a section is about: the brand on screen, the whole organization, or the signed-in person. */
type Group = "marque" | "organisation" | "moi";

/** `platformOnly`: only the Nyra team (platform admins) sees it, whatever the person's role in the organization. */
type Section = { id: string; label: string; icon: IconName; group: Group; adminOnly?: boolean; platformOnly?: boolean; render: (data: SettingsData) => ReactNode };

/** The brand's page: its identity, then what is set aside, then the rare actions. */
function General() {
  const { admin, platformAdmin } = useOrg();
  return (
    <>
      <Profile />
      {admin ? <Logos /> : null}
      {admin ? <Packshots /> : null}
      <Exclusions />
      {platformAdmin ? <Schedule /> : null}
      {platformAdmin ? <Indexation /> : null}
      <DangerZone />
    </>
  );
}

/** The rows of each group of « Général » (identity, logos, packshots, excluded images, automatic reads, maintenance, danger zone): what its skeleton stands for. */
const GENERAL_GROUPS = [3, 1, 1, 1, 3, 1, 1];

const SECTIONS: Section[] = [
  { id: "account", label: "Profil et sécurité", icon: "user", group: "moi", render: () => <Account /> },
  { id: "notifications", label: "Notifications", icon: "bell", group: "moi", render: () => <Notifications /> },
  { id: "general", label: "Général", icon: "idBadge", group: "marque", render: () => <General /> },
  { id: "collections", label: "Collections", icon: "folders", group: "marque", adminOnly: true, render: () => <Collections /> },
  { id: "team", label: "Équipe", icon: "users", group: "organisation", render: () => <Suspense fallback={<SettingsSkeleton groups={[3]} />}><Team /></Suspense> },
  { id: "audit", label: "Journal d'activité", icon: "eye", group: "organisation", adminOnly: true, render: () => <Audit /> },
  { id: "detection", label: "Détection", icon: "radar", group: "organisation", platformOnly: true, render: (data) => <Detection data={data} /> },
  { id: "usage", label: "Usage", icon: "stats", group: "organisation", platformOnly: true, render: () => <Usage /> },
  { id: "reading", label: "Lecture des sites", icon: "worldSearch", group: "organisation", platformOnly: true, render: (data) => <Reading data={data} /> },
];

function SectionLink(props: { section: Section; active: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-current={props.active ? "page" : undefined}
      onClick={props.onPick}
      className={cx(
        "flex h-9 items-center gap-2.5 rounded-lg px-3 text-left text-sm whitespace-nowrap",
        "relative",
        props.active ? "text-ink" : "text-muted hover:bg-sunk hover:text-ink",
      )}
    >
      <Icon name={props.section.icon} size={16} className={props.active ? "text-ink" : "text-faint"} />
      {props.section.label}
    </button>
  );
}

function Nav(props: { sections: Section[]; activeId: string; onPick: (id: string) => void }) {
  const { org, brand } = useOrg();
  const titles: Record<Group, string> = { moi: "Mon compte", marque: brand.name, organisation: org.name };
  const lit = useLit<HTMLElement>("[aria-current=page]", props.activeId);
  return (
    <nav ref={lit.root} aria-label="Sections des réglages" className="relative flex flex-wrap gap-1 lg:sticky lg:top-6 lg:w-52 lg:shrink-0 lg:flex-col lg:flex-nowrap lg:self-start">
      <LitMark box={lit.box} armed={lit.armed} className="bg-selected shadow-[inset_0_0_0_1px_rgb(26_51_0/0.07)]" />
      {(["moi", "marque", "organisation"] as Group[])
        .filter((group) => props.sections.some((section) => section.group === group))
        .map((group, index) => (
          <div key={group} className="contents">
            <p className={cx("hidden truncate px-3 pb-1 text-xs text-muted lg:block", index > 0 && "pt-4")} title={titles[group]}>{titles[group]}</p>
            {props.sections
              .filter((section) => section.group === group)
              .map((section) => (
                <SectionLink key={section.id} section={section} active={section.id === props.activeId} onPick={() => props.onPick(section.id)} />
              ))}
          </div>
        ))}
    </nav>
  );
}

export function Settings() {
  const { admin, platformAdmin, staffView } = useOrg();
  const settings = useSettings();
  const [params, setParams] = useSearchParams();

  if (!settings.isLoading && (settings.error || !settings.data)) return <EmptyState title="Réglages indisponibles" body={errorMessage(settings.error)} />;

  // A platform admin has no membership, so no e-mail of Nyra to switch on or off.
  // An address `?section=usage` of someone who may not see it lands on « Général », like an unknown section.
  const visible = SECTIONS.filter((section) => (admin || !section.adminOnly) && (platformAdmin || !section.platformOnly) && !(staffView && section.id === "notifications"));
  const active = visible.find((section) => section.id === params.get("section")) ?? visible.find((section) => section.id === "general") ?? visible[0];
  return (
    <>
      <PageHeader title="Réglages" />
      <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
        <Nav sections={visible} activeId={active.id} onPick={(id) => setParams({ section: id }, { replace: true })} />
        <div key={active.id} className="enter min-w-0 max-w-3xl flex-1">
          <h2 className="mb-6 text-lg font-medium tracking-tight">{active.label}</h2>
          <Swap loading={!settings.data} skeleton={<SettingsSkeleton groups={active.id === "general" ? GENERAL_GROUPS : [3]} />}>{() => active.render(settings.data!)}</Swap>
        </div>
      </div>
    </>
  );
}
