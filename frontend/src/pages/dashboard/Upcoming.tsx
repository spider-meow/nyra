import { useState } from "react";
import { Link } from "react-router";
import { StatusBadge, cx, statusDot } from "../../components/ui";
import { daysText } from "../../lib/format";
import { useOrg } from "../../lib/org";
import type { Status, Upcoming as UpcomingItem } from "../../types";

const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "short" });
const monthName = new Intl.DateTimeFormat("fr-FR", { month: "short" });
const DAY = 86_400_000;
const WINDOW = 90;

function dayMonth(iso: string): string {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "·";
  return `${date.getDate()} ${monthFormat.format(date).replace(".", "")}`;
}

const statusOf = (days: number): Status => (days < 0 ? "expire" : days <= 30 ? "<30j" : "<90j");
const place = (days: number) => `${(Math.min(WINDOW, Math.max(0, days)) / WINDOW) * 100}%`;

/** The first day of each of the next months that fall inside the window, as a distance in days from today and a short name. */
function monthMarks(now = new Date()): { days: number; label: string }[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const marks: { days: number; label: string }[] = [];
  for (let step = 1; step <= 3; step++) {
    const first = new Date(today.getFullYear(), today.getMonth() + step, 1);
    const days = Math.round((first.getTime() - today.getTime()) / DAY);
    if (days >= 12 && days < WINDOW) marks.push({ days, label: monthName.format(first).replace(".", "") });
  }
  return marks;
}

/** One dot per visual on a line from today to 90 days; the one under the pointer in the list below grows, and its name floats above it. */
function Timeline(props: { items: UpcomingItem[]; hovered: number | null }) {
  const { items, hovered } = props;
  // The name stays (faded out) after the pointer leaves, so the tip glides away instead of vanishing.
  const [last, setLast] = useState(0);
  if (hovered !== null && hovered !== last) setLast(hovered);
  const shown = items[last] ?? items[0];
  return (
    <div className="relative mx-2 h-[72px]" aria-hidden>
      <span
        className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs whitespace-nowrap text-paper transition-[left,opacity] duration-(--motion-move) ease-(--ease-enter)"
        style={{ left: place(shown.days_left), opacity: hovered === null ? 0 : 1 }}
      >
        {shown.filename}
      </span>
      <span className="absolute inset-x-0 top-9 h-px bg-line-strong" />
      <Mark left="0%" label="Aujourd'hui" />
      {monthMarks().map((mark) => <Mark key={mark.label} left={place(mark.days)} label={mark.label} />)}
      {items.map((item, index) => (
        <span
          key={item.reference_id}
          className={cx("absolute top-9 -mt-1.5 -ml-1.5 h-3 w-3 rounded-full transition-[transform,box-shadow] duration-(--motion-base)", statusDot[statusOf(item.days_left)], hovered === index ? "scale-150 shadow-[0_0_0_4px_rgb(26_51_0/0.12)]" : "")}
          style={{ left: place(item.days_left) }}
        />
      ))}
    </div>
  );
}

function Mark(props: { left: string; label: string }) {
  return (
    <span className="absolute top-9 flex flex-col items-start gap-2.5" style={{ left: props.left }}>
      <span className="h-2 w-px bg-line-strong" />
      <span className="text-xs whitespace-nowrap text-muted">{props.label}</span>
    </span>
  );
}

/** What the list shows while the first answer is on its way: five rows that `reveal` turns into real ones. */
const WAITING: UpcomingItem[] = Array.from({ length: 5 }, (_, index) => ({ reference_id: `wait-${index}`, filename: "xxxxxxxxxxxxxxxxxx.jpg", expiry_date: "2026-01-01", days_left: 30, online: true }));

/** Rights expiring in the next 90 days, and whether each visual is still online. */
export function Upcoming(props: { items: UpcomingItem[]; loading: boolean; index: number }) {
  const { link } = useOrg();
  const [hovered, setHovered] = useState<number | null>(null);
  const items = props.loading ? WAITING : props.items;
  return (
    <section className="enter flex flex-col gap-6" style={{ "--i": props.index } as React.CSSProperties}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-base font-medium">Échéances des 90 prochains jours</h2>
        <Link to={link("library")} className="text-[13px] text-ink underline decoration-ink/30 underline-offset-[3px] hover:decoration-ink">Toute la bibliothèque</Link>
      </div>
      {items.length ? (
        <>
          {props.loading ? <div className="h-[72px]" /> : <Timeline items={items} hovered={hovered} />}
          <ul>
            {items.map((item, index) => (
              <li
                key={item.reference_id}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
                className="relative -mx-3 grid h-12 grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-4 rounded-lg px-3 text-sm transition-colors before:absolute before:inset-x-3 before:top-0 before:h-px before:bg-line first:before:hidden hover:bg-sunk sm:grid-cols-[72px_minmax(0,1fr)_150px_96px]"
              >
                <span className="reveal w-fit text-ink-soft" title={item.expiry_date}>{dayMonth(item.expiry_date)}</span>
                <span className="reveal w-fit max-w-full truncate">{item.filename}</span>
                <span className="reveal w-fit"><StatusBadge status={statusOf(item.days_left)} label={daysText(item.days_left)} /></span>
                <span className={cx("reveal hidden w-fit justify-self-end text-[13px] sm:block", item.online && item.days_left < 0 ? "text-expired" : "text-muted")}>
                  {item.online ? "En ligne" : "Pas trouvé"}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted">Aucune échéance dans les 90 prochains jours.</p>
      )}
    </section>
  );
}
