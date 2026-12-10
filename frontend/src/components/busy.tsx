import type { ReactNode } from "react";
import { errorMessage } from "../lib/api";
import { useRefreshing } from "../lib/busy";
import { usePresence } from "./feedback";
import { Button, EmptyState, cx } from "./ui";

/**
 * The three states of a request that is shown (AXE-632), written once; `docs/ETATS_DE_CHARGEMENT.md` says what each page does:
 * - first load, nothing to show yet: a skeleton built from the markup of what arrives, with `Bar` for text and `Skeleton` for images and blocks (`SkeletonGrid` for a grid of cards);
 * - refresh with the content already there: `Refreshing` (the content stays exactly as it is, `aria-busy` and a polite announcement; the bar of
 *   `NavProgress` shows the wait);
 * - failure: `LoadError` when there is nothing to show, `RefreshFailed` above the content that is.
 */

/**
 * The first load handing over to the content: the skeleton fades out over the content while the content fades in, both in the same
 * place, instead of the skeleton vanishing and the content appearing. `children` is a function so it only runs once there is data.
 * The skeleton is out of the flow while it leaves (clipped to the content, never pushing it).
 */
export function Swap(props: { loading: boolean; skeleton: ReactNode; children: () => ReactNode }) {
  const skeleton = usePresence(props.loading);
  if (props.loading) return <>{props.skeleton}</>;
  return (
    <div className={cx("relative", skeleton.mounted && "overflow-clip")}>
      {skeleton.mounted ? (
        <div aria-hidden inert className="swap-out pointer-events-none absolute inset-x-0 top-0 z-10" onAnimationEnd={skeleton.onAnimationEnd}>
          {props.skeleton}
        </div>
      ) : null}
      <div className="enter">{props.children()}</div>
    </div>
  );
}

/** Wraps content that stays on screen while a refresh comes (`active`): `aria-busy` and a polite announcement after 200 ms. The content is NOT dimmed and the focus is never moved: the bar at the top of the screen (`NavProgress`) says that something is loading. */
export function Refreshing(props: { active: boolean; children: ReactNode; label?: string; className?: string }) {
  const show = useRefreshing(props.active);
  return (
    <div aria-busy={props.active} className={cx("relative", props.className)}>
      <span role="status" className="sr-only">{show ? props.label ?? "Mise à jour des résultats…" : ""}</span>
      <div className="fade-in">{props.children}</div>
    </div>
  );
}

/** The first load of a grid of cards: the same columns as the grid it stands for, each cell the skeleton of one real card (`children`), so nothing jumps when they arrive. */
export function SkeletonGrid(props: { count?: number; className: string; children: ReactNode }) {
  return (
    <div className={props.className} aria-busy="true">
      {Array.from({ length: props.count ?? 8 }, (_, index) => <div key={index}>{props.children}</div>)}
    </div>
  );
}

/** Nothing to show and the request failed: why, and a way to try again. */
export function LoadError(props: { title: string; error: unknown; onRetry: () => void; retrying?: boolean }) {
  return <EmptyState title={props.title} body={errorMessage(props.error)} action={<Button loading={props.retrying} onClick={props.onRetry}>Réessayer</Button>} />;
}

/** The content is there but its refresh failed: it may be out of date, and it says so (announced at once) next to a way to try again. */
export function RefreshFailed(props: { error: unknown; onRetry: () => void; retrying?: boolean }) {
  return (
    <p role="alert" className="fade-in mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-soon-soft px-4 py-2.5 text-sm text-soon">
      La mise à jour a échoué, ce qui est affiché peut être périmé : {errorMessage(props.error)}
      <Button size="sm" loading={props.retrying} onClick={props.onRetry}>Réessayer</Button>
    </p>
  );
}
