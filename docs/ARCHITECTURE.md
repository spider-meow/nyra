# Architecture

Nyra is a deterministic pipeline, not an agent: every step reads inputs,
does one job, and writes outputs. There is no LLM anywhere in the runtime
path — matching decisions come from perceptual hashes and CLIP embeddings,
reproducible given the same inputs and thresholds.

## Processes

```
 browser ──HTTPS──▶  web  (nyra serve)            worker  (nyra worker) × N
                     FastAPI + built interface     Chromium, CLIP
                     validates, stores, enqueues   claims jobs, runs them
                          │        │                    │        │
                          ▼        ▼                    ▼        ▼
                     ┌──────────────────────────────────────────────┐
                     │ Supabase: Postgres (+ jobs table), Storage,  │
                     │ Auth (JWTs verified locally by the backend)  │
                     └──────────────────────────────────────────────┘
```

- **web** answers every HTTP request quickly. Uploading a reference hashes
  it and stores it (seconds); anything slower — reading a site,
  comparing, computing embeddings, building a report — becomes a row in
  `jobs`. The web image has neither Chromium nor torch.
- **worker** claims queued jobs (`FOR UPDATE SKIP LOCKED`), at most one
  running job per **organization** (its brands take turns), organizations
  in parallel across workers. It heartbeats every 30 s and while it reports progress; a job
  whose heartbeat stops (crash, redeploy) is marked failed by the next
  worker instead of staying "running" forever. Cancellation is a flag the
  worker checks between steps. SIGTERM (a deployment) is the same flag: the job stops at its next page or batch
  and goes back in the queue at once, without using a retry (`jobs.requeue`); one that was killed instead is
  taken back by `reap_stale`, lighter and without the pages it was reading, and told why from the heartbeat's
  `progress.diag` (memory, pages in flight). See « Staying up » in `DEPLOYMENT.md`. A page's images are downloaded,
  processed and stored in waves of `IMAGE_DOWNLOADS_PER_PAGE`, and only a working-size copy of each new image
  waits for its embedding; a Chromium or driver death is survived up to 3 times per read. **Chromium is kept small during a long read:** each page is read
  in a page of its own, closed after it, and the browser is started again every `RECYCLE_AFTER_PAGES` (10) pages, when no reader is in the middle of a page (not a death,
  not counted in `browser_restarts`). Before this, one page and one browser lived for the whole read and a site of 150 heavy pages took the worker past its memory
  limit (measured on production, 30 October 2026: the kernel killed Chromium twice, then the worker at page 64 of 163, at one page at a time).
- The interface polls one cheap endpoint (`jobs/current`) — every 2 s
  while something runs, every 20 s otherwise — and refreshes the lists a
  finished job changed.

**One pass at a time per organization.** Queue rules (`cloud/jobs.py`): `enqueue` takes an advisory lock per
organization, `claim` skips an organization that has a job running, and the unique index `jobs_one_running_per_org`
backs both. A job started **by hand** (`manual`: `crawl`, `check`, `locate`, `match`, `report`) is refused with a 409 as
soon as another job but an `index` is queued or running anywhere in the organization; the answer names the job (kind,
brand, who started it, since when) and `jobs/current` carries the same in `organization` (the jobs of the other
brands) so the interface disables the buttons and links to that brand. Who: the e-mail for an administrator, « un
membre de l'équipe » for a `client` member (decided in `jobs.holder`, on the server, from the role of the person who
asks). What **follows an action** is queued behind without error and never blocks a launch: the indexing after an
upload or an adoption, the comparison after an exclusion or a change of the logos setting (`behind_running`); an `index`
asked by hand joins the one already waiting. Cancelling is never refused (per brand: from the brand of the running
job). A job that crashes or overruns leaves `running` (`reap_stale`, `fail_running`), which frees the organization. The
monthly pass (AXE-523) is a launch by the system: it must queue without being refused, to wait for its turn. The reverse holds too: a monthly read still **waiting** (`params.scheduled`) does not stop a launch by hand (`enqueue(manual=True)` ignores it, `claim` serves the manual job first and the scheduled one after); a scheduled read already **running** blocks like any other job. One running job per organization stays guaranteed by the unique index.

**Who launches a read (AXE-682, `brand_staff_dep` in `cloud/routes/common.py`).** Only the Nyra team (platform admins) starts a job by hand: `POST .../jobs/crawl`, `check`, `match`, `index`, `GET .../jobs/estimate` (it only serves to launch) and `POST .../jobs/{id}/cancel` answer 403 « Réservé à l'équipe Nyra. » to an administrator of the organization (and to a client), and write nothing. The same dependency guards the packshot feedback routes: one rule, not two copies. What a client's own action queues goes through `jobs.enqueue` on the server, not through these routes, so it still runs: the indexing after an upload or an adoption, the comparison after an exclusion. `jobs/current`, `jobs` and `scans` stay readable by every member (a client follows a monthly read). Still open to an organization's administrator: `locate` (one visual) and `reports`. The interface hides the buttons in a later change (AXE-683): until then a client's click gets the 403 as an error message.

**Global caps (AXE-530).** On top of one job per organization, `claim` keeps two caps, all organizations together:
`NYRA_MAX_HEAVY_JOBS` (default 1) on the jobs that read sites (`crawl`, `check`, `locate`) and `NYRA_MAX_MODEL_JOBS`
(default 1) on those that analyse images (`index`, `match`: CLIP model); `report` has none. A job takes a place of its
own kind only, and a running job whose `heartbeat_at` is older than `STALE_AFTER_SECONDS` holds none (a dead worker's
row). The count and the take are serialized by a transaction-level advisory lock (`jobs:claim`), because the unique
index cannot see other organizations. The excess stays `queued`: nothing is refused. Among the jobs that may start,
the organization whose last job started least recently goes first, then the oldest job (a `locate` after the others), so
an organization with many queued jobs does not push the others back. `jobs/current` marks each queued job of the brand
`waiting_for_capacity` when its organization runs nothing while its kind has no place: a yes or no, with nothing about
the other organizations' jobs. A worker process runs one job at a time and one `worker` container is started, so the caps
only matter with two workers or more (see `DEPLOYMENT.md`).

**One domain at a time (AXE-530).** `claim` also keeps a `crawl` or `check` queued while a running job reads one of
its domains (host without `www.`, any organization): a `crawl` reads the sites of `params.site_ids`, or all the
brand's sites when none is given; a `check` reads the sites that are the keys of `params.pages` (`_hosts` in
`cloud/jobs.py`). The other kinds read no site. When the domain cannot be told (the sites were deleted, odd params),
the job conflicts with nothing and starts: the worker then fails it with its own message, rather than the job
waiting for ever. A job held back by a domain is `waiting_for_capacity` like one held back by the cap.

**Scheduled reads, twice a month (AXE-523, then the twice-a-month rhythm; `cloud/schedule.py`).** A brand whose schedule is on (`brand_schedules`; **on at creation** since AXE-684, see below; off for the brands that existed before until someone switches it on) is read
**twice a month**: a `crawl` with `fresh` and the comparison after it, queued by the worker, `created_by` NULL (« la lecture
mensuelle automatique » in `jobs.holder`), `params.scheduled`. *When:* the **first read between the 1st and the 3rd** and the **second between the 13th and the 16th**, at an hour that is a quarter-hour
slot between 02:00 and 05:00 UTC. Three numbers come from the brand's uuid, never `hash()`, so customers spread out: the first day (`default_day`, 1 to 3, the one the team may change: `brand_schedules.day_of_month` now holds *that* day; a stored day outside 1 to 3, from when 1 to 28 was allowed, reads as the default), the second day (`second_day`, 13 to 16, not settable) and the slot (it keeps its former formula, so no brand moved). *Due* (`is_due`, pure): on, a read date of this month passed, and not queued since the start of that date's half of the month (the 1st or the 13th at 00:00 UTC; `due_since`): a worker
stopped on the day queues it once when it is back; a half-month is never read twice, whatever the restarts or a change of day (a read on the 1st stays the half's read if the team moves the day to the 3rd), and a read missed in one half is not made up in the next; `enable` on a brand never read, after one of the dates of this month, marks it as read now (its first read is the next date); on a brand already read it changes nothing to `last_run_at` (a new day or a switch off and on skips no read and makes none twice). *Atomic:* `enqueue_due` claims a brand with
`UPDATE ... WHERE <the due test> RETURNING` and queues the `crawl` in the same transaction (one savepoint per brand), so
two workers queue one read and a failure leaves the brand due (logged, tried again 5 minutes later; one full trace per brand and hour). The dates come from each brand's uuid, so the database cannot tell by itself which brands are due: `brand_schedules.next_due_at` (migration `20261102000047`, AXE-709) holds the next date `next_run` works out, and a pass reads only the schedules whose date has passed or is not worked out yet (`null`, `SCAN_LIMIT` = 100 at a time, 20 pages at most, never twice in a pass): each is launched or given its next date, which takes it out of what is read, so a pass with nothing due reads almost nothing and no number of schedules is left out. A switch on (`enable`, hence a change of day) clears the date; a launch writes the next one with its claim. The code stays the rule, the column is an indexed copy. **Without the migration** the worker says so once an hour (« apply migration 20261102000047 ») and looks at every active schedule, up to 2,000 (`_scan_all`), the oldest read first. It goes through
`jobs.enqueue` without `manual`: it waits behind a job of the same organization (AXE-529), the global caps and the domain rule
(AXE-530) and is never refused; if a *scheduled* read of the brand already waits or runs, that is the period's read and nothing is
added; if the read in the way was started by hand (maybe partial), the brand is left as it was and tried again at the next pass. A brand without a site is marked done with a warning (else it would be retried for ever). *Per pass:* at most
`MAX_PER_TICK = 3` brands, because after a stop of the worker dozens can be due; the rest go at the next pass. *Order:*
`claim` serves a scheduled job after the jobs started by hand (one more key of its `ORDER BY`, before the fairness
between organizations). Each launch writes one `schedule.run` row in the audit log (identifiers and counters, no user).
*Switch:* `NYRA_SCHEDULER=0|false|off` stops it. *Limits:* the worker looks every 5 minutes but not during a job (it runs
one at a time), so a read can start a few hours late; it could not have started before the running job ended anyway. **Twice a month doubles the pages read** against the monthly page quota (`pages_per_month`, per organization): check the quotas of the organizations that are close to theirs.

*Setting (`cloud/routes/schedule_settings.py`):* `GET .../brands/{brand_id}/schedule` (any member) gives `{enabled, day_of_month, default_day, next_run_at, last_read_at}`; a brand without a row reads as off, with its default day. `PUT` (administrators) takes `{enabled, day_of_month}` (nothing else accepted; the day of the first read, 1 to 3, is required to switch on and ignored to switch off; the answer also gives `second_day`), calls `schedule.enable` / `disable` and writes `schedule.enable` (with the day) / `schedule.disable` in the audit log in the same transaction, then answers like the `GET`. A `PUT` that asks for what already is (same state, same day) changes nothing and so writes no trace; one that only changes the day writes one `schedule.enable` with the new day. The text shown to the person says « tôt le matin » (the slots, 02:00 to 04:45 UTC, are 03:00 to 05:45 in winter and 04:00 to 06:45 in summer in Paris). `next_run_at` comes from `schedule.next_run` (pure, same rule as `is_due`): this month's date for a brand not read this month (already past = it goes at the next pass of the worker), next month's otherwise; null when off. `last_read_at` is NOT `brand_schedules.last_run_at` (that column is the due rule and is also a mark set by `enable` on a never-read brand): it is the `finished_at` of the latest `crawl` job with `params.scheduled` and status `done` of the brand (null if none; a manual, failed or cancelled read does not count). The audit screen shows `schedule.*` and `digest.*` with no author as « Lecture automatique ».

**A brand is read by itself, or the team is told (AXE-684).** Since a client cannot launch a read (AXE-682), a brand with no active schedule would never be read. `schedule.enable_new_brand` (called where a brand is created: `POST .../brands`, `POST /api/staff/organizations`, `nyra cloud-create-org`) switches the schedule on, on the brand's default day, in the same transaction, traced `schedule.enable` with `default: true`. For the brands that already exist, `schedule.coverage` counts, for the back office and `/api/workerz`, the brands with a site and **no active schedule** (alert `reads_unscheduled`, always on) and the active ones with **no finished read for D days** (`reads_late`, `NYRA_ALERT_READ_LATE_DAYS`, off at 0): numbers only. Nothing is read or switched on in silence: `nyra cloud-schedules` counts and, with `--apply`, gives a schedule to the brands that have none (never to one switched off on purpose), "the algorithm proposes, a person decides". A brand with no site is not counted (nothing to read).

**Monthly e-mail (AXE-523, `cloud/digest.py`).** ONE e-mail per organization and per month, to its administrators who are allowed and want it (see « Who receives
it » below; at most 10), sent by the worker through `mailer.send` (Resend; Supabase is not involved). *It says,* per brand and as figures only (no file name: the lists are in the application, AXE-706/707):
(1) the visuals **to treat**: matches found since the last e-mail sent to the organization (35 days if none) on a visual
whose rights have expired (unlimited rights excluded) and with no decision yet, counted per visual. A match is dated by the later of the site
image's `first_seen` and the reference's `created_at`, not by `matches.created_at`, which every pass that rewrites a match sets
again (a re-indexed reference, a new threshold); (2) the visuals of the library expiring within 30 days, and (3) in 31 to 90
days (`SOON_DAYS`, `LATER_DAYS`: the only place of the two thresholds; a visual is in one figure at most; expired ones are in
neither); (4) a warning when the brand's last read looks incomplete (`crawl_runs.suspect`: nothing is marked removed), was
stopped by the month's page limit (`result.quota_reached` of the scheduled `crawl`) or is not finished (its scheduled read
is not `done`, or still due). The mail is **one**, divided into one block per brand (`email_layout.Brand`): the brands with something first, a brand with nothing in one short line
(« Rien à traiter ce mois-ci »), one button per brand (`NYRA_PUBLIC_URL` + `/o/<org>/b/<brand>/review` when something is to treat, else `/library`); the totals of the organization on top only when several brands have something. At most `MAX_CARDS` (20) blocks, the quiet brands go first, the rest in one line
(about 3 KB a block at most: under the layout's 90 KB). The subject names the organization and the two urgent figures. No migration: the one-per-month key `monthly:<org_id>:<YYYY-MM>` is unchanged. Every name is escaped in the HTML; no word on billing.
*When:* at least one brand has the scheduled reads on, the date of the **second** read of the latest brand (13th to 16th) has passed, so the mail follows both reads of the month (a brand counts only if its
`brand_schedules` row existed before that date: `created_at`, which a switch off and on does not change; one switched
on after the date is read at the next date and mails next month), and no scheduled read of the
organization waits or runs, or 48 hours have passed since that date (the alert does not depend on the read: if it failed,
the mail says so); never twice a month. It leaves only if there is something to say; else the month is `skipped`.
*Once:* `claim` is one `INSERT ... ON CONFLICT DO UPDATE ... WHERE status = 'sending' AND <30 minutes old> AND attempts < 5
RETURNING`: two workers cannot both send. A claim left `sending` (worker dead, or a refusal) is taken again after 30 minutes,
5 attempts at most, always with the idempotency key `monthly:<org_id>:<YYYY-MM>`, so Resend never sends twice even if the
worker died between the send and the mark. After 5 attempts the worker gives up and warns once a day. Without
`RESEND_API_KEY` + `NYRA_MAIL_FROM` (or with a worker started without e-mail settings) nothing is claimed or marked and one warning an
hour is logged; without `NYRA_PUBLIC_URL` it leaves without links, with one warning an hour. *Which organizations:* `due_orgs`
filters in SQL by organization (the scheduled reads on, the 13th or later, not handled yet: the exact date of each brand is checked in Python), 200 per page in
`org_id` order, 5 pages at most per pass, and reads an organization whole. *Recovery:* if Resend answers 409
`invalid_idempotent_request` (same key, other body: an earlier attempt sent the mail and died before marking it, and the
content changed since), the mail has left: the month is marked `sent`, `digest.sent` carries `recovered: 1`.
More than 10 recipients: the first 10 (sorted) get it; `digest.sent` holds `recipients` (those who receive it) and `admins` (all the administrators), and a warning is logged. *Audit:* `digest.sent`
(counters only), `digest.skipped` (`reason`: `nothing`, `no_admin`, `no_recipient`), `digest.failed` (error type and attempt). *Switch:* `NYRA_SCHEDULER` (the same as the reads).
*Limits:* a reimport of the library gives the visuals new ids with no `reviews`: a visual already decided is « new » again; after
more than 24 hours spent in `sending` (the worker down for a day between a successful send and its mark) Resend's idempotency
key (valid 24 hours) no longer protects: the mail could leave twice; a visual that expires while already online appears in the 30-day list of the e-mail before, not as « new ».

**Who receives the monthly e-mail, and the notification settings (AXE-523, `cloud/routes/notifications.py`).** Two switches on
`memberships` (migration `20261025000035`), both `true` by default, for existing and new members: `monthly_email_allowed`
(the Nyra team's, per person and organization) and `monthly_email_wanted` (the person's own). ONE pure rule,
`digest.receives_monthly(role, allowed, wanted)`: role `admin` AND allowed AND wanted. A `client` never receives it,
whatever the switches. `digest.recipients` reads the members once and gives (administrators, sorted recipient addresses); the
read happens BEFORE the month is claimed. If nobody receives it the month is `skipped` with the reason `no_recipient`
(`no_admin` when the organization has no administrator at all; `nothing` comes first when there is nothing to say), without
an error. Without the migration the columns are missing: `recipients` raises `UndefinedColumn`, `digest.run` lets it through,
NOTHING is claimed or marked, and the worker logs one warning an hour naming migration `20261025000035`; apply it and the
month's e-mail leaves at the next pass. *Routes:* `GET /api/orgs/{org_id}/me/notifications` (any member) gives
`{monthly_email: {wanted, allowed, eligible}}` (`eligible`: the role is `admin`; `allowed` is shown, never changed, by the
person). `PUT` (the caller's own line only: the member is the session's, there is no member identifier in the path or the body)
takes `{monthly_email: bool}` (nothing else, 422) and writes `notifications.update` (`monthly_email`) in the same transaction,
only if the value changes (the same value: 200, no trace). `PUT /api/staff/organizations/{org_id}/members/{user_id}/notifications`
(platform admins only; the person must be a member of that organization, else 404) takes `{monthly_email_allowed: bool}` and
writes `notifications.staff_update` (the person as object, `monthly_email_allowed`), again only on a change. The back
office reads both flags in `GET /api/staff/users` (memberships). *Row level security:* `memberships` has an « org admins
manage memberships » policy (all commands), so an administrator could change their own row through Supabase's public API; the
trigger `guard_member_notifications` refuses, for the roles `anon` and `authenticated`, any change of
`monthly_email_allowed`, any change of another person's `monthly_email_wanted`, and a new row that does not start with both
on; the backend (service role / owner) is not touched; the function pins `search_path = ''`. *Delete* (migration `20261027000037`, AXE-578): the same trigger refuses, for those roles, the `DELETE` of a row the team
blocked (`monthly_email_allowed = false`), so an administrator can no longer delete a co-administrator's row and recreate it with the
defaults; the backend's removal of a member is not touched. `TRUNCATE` is not covered (no route of the public API exposes it). *Before migration 35,* `GET /api/staff/users`
still works (`users_overview` reads both columns through `to_jsonb` with `true` as the default). *Screens:* Réglages > Notifications (a section of « Mon compte »; the
list of e-mails a person can switch off, one for now: « Résumé mensuel »; boxes disabled with a sentence for a non-administrator
and for « bloqué par l'équipe Nyra »; a sentence says the service e-mails, invitation and new password, are Supabase Auth's and
cannot be switched off); back office > Comptes, « administrateurs d'organisation »: a box « Autorisé » per person, and
« a choisi de ne plus le recevoir » when the person said no. The mail ends with the way to stop it, with a link to
`/o/<org>/b/<first brand>/settings?section=notifications` when `NYRA_PUBLIC_URL` is set.

**Invitations still waiting (AXE-676, `cloud/routes/members.py`).** An invited person is a member at once (`POST .../members` adds the `memberships` row), so « pending » is read from Supabase Auth, never stored: `pending` is `invited_at IS NOT NULL AND email_confirmed_at IS NULL` on `auth.users` (read through `to_jsonb`, like `users_overview`: a schema without the columns reads as nobody pending), `invited_at` is when the mail left. `GET .../members` gives both for every member (`invited_at` only while pending). *Resend:* `POST .../members/{user_id}/resend` (administrators) sends the invitation mail again to a member who is pending (404 not in the team, 409 already accepted); it counts against the organization's mails of the day like the first one (429 when none is left, given back on a 502) and writes `member.reinvite` (no address). *Cancel* is the existing `DELETE .../members/{user_id}`: the membership goes, the account stays (unused, powerless). `find_or_invite_user` now sends the mail again to an existing account that never opened its invitation (an address invited by another organization, or after a cancel), where it used to answer « has an account: no mail », so a cancelled invitation can be given again; `invite_member` refuses an address already in the team before any mail (409), « Renvoyer » is for that. *Limits:* resending relies on Supabase's admin invitation accepting an account that is invited and not confirmed (GoTrue re-sends it): **not run against a real Supabase here**, the tests use a stand-in. A pending administrator counts as an administrator for « keep at least one » (`_keep_one_admin`).

**E-mails page of the back office (`cloud/email_registry.py`, `cloud/routes/staff_emails.py`).** `email_registry.ENTRIES` lists every e-mail of the
product: `key`, `label`, `description`, `sender` (`nyra`: sent by `mailer`; `supabase`: sent by Supabase Auth from `supabase/templates/`, never by Nyra) and
`sample(banner=None)` giving `(subject, html, text)` from invented data (« Maison Exemple »). The monthly e-mail's sample is the real `digest.build` on made-up
data; the two Supabase samples are the template files with their `{{ .Variable }}` replaced by example values (the web image copies `supabase/templates`).
*Rule:* `mailer.send` and `mailer.deliver` take a required keyword `kind`, a key of the registry; `test_every_mail_kind_is_registered` reads the
syntax tree of every module and fails for a call whose `kind=` is not a literal key of the registry (or the `.key` of an entry taken from it), and for a
registered `nyra` e-mail that no code sends. *Routes* (platform admins only; the tests of `test_email_registry.py`): `GET /api/staff/emails`
(`configured` = key AND valid sender, `sender`, the entries with `can_send_test`; never the key), `GET /api/staff/emails/{key}/preview` (`subject`, `html`,
`text`; works when sending is not configured; 404 for an unknown key), `POST /api/staff/emails/{key}/test` (body empty or `{}`, any field is a 422): sends the sample, with
`[TEST]` in the subject and a banner above the title (the layout's `banner=`), to the address of the signed-in account ONLY, through `mailer.deliver` (no organization, so no client's daily
allowance is used). 400: Supabase e-mail or an account without an address; 503: not configured; 502: Resend's refusal or a timeout (message cut at 200 characters, no key);
429 with `Retry-After`: 10 tests already attempted in the last hour by the account. Counting and writing the attempt's `email.test` row (`result` = `started`) are one short
transaction under a per-account advisory lock (`pg_advisory_xact_lock`), so simultaneous requests cannot exceed the limit (tested with 30 at once: 10 sent, 20 refused); an attempt counts
even if the network or the code fails after it, and only `started` rows are counted. The lock is released BEFORE the network call (no transaction is open during it); its result is then
traced in a second row, `email.test` with `result` = `sent` or `failed` (no organization; `kind` and `result`, never an address or a content). The page (`/back-office/emails`) shows each e-mail
with « Aperçu » (the HTML in an `<iframe sandbox="">`: no script, no active link, plus the text version) and « M'envoyer un test » (not replayed on a 429).

**The layout of every e-mail (`cloud/email_layout.py`).** Never write an e-mail's HTML by hand: `compose(title, preheader, blocks, *, banner=None, footer=None)` gives `(html, text)` from
blocks that are plain dataclasses: `Paragraph(text)`, `Stats([(value, label, tone)])` (2 to 4 figures in one row), `Brand(title, [(value, label, tone)], notes=[...], button=Button(label, url), quiet="...")`
(a card: a brand, its figures as coloured pills, its yellow warnings, its button; with no figure only `quiet` is said). Tones: `red` (to treat / expired), `orange` (urgent), `yellow` (soon), `neutral` (add `green` the day an e-mail needs it). Everything from outside is escaped; a
button or footer link whose address is not `http(s)://host` is left out. *Constraints of mail clients, all held by the layout and tested in `test_email_layout.py`:* tables with `role="presentation"`
and styles written in the tags (the `<style>` block only holds dark mode and small screens); no image, font or sheet from outside; 600 px wide, one column on a phone; every text/background pair of the palette
(the application's: text `#1a3300`, fond `#fdfcf8`, carte `#fff`, jaune `#f6e27f`; dark `#12170d` / `#1c2415`) at 4.5:1 or more; HTML under 90 KB (Gmail clips near 102 KB: the layout cuts nothing, the caller bounds the blocks it sends, and a warning is logged past the limit); the text version comes from the same blocks. The test mails of the back office pass `banner=` (a line above the title). The Supabase templates are the only HTML written by hand.

**Ajouter un e-mail.** (1) Write the render function (pure, tested on invented data): it builds blocks and calls `email_layout.compose`; give it an optional `banner` it passes on. (2) Add an `Entry` to `ENTRIES` in `cloud/email_registry.py`:
a short unique `key` (`[a-z_]+`), `label`, `description`, `sender` and a `sample()` that calls the render function on invented data (never a client's).
(3) Send it with `mailer.send(..., kind="<key>")` (an organization's mail, counted against its daily allowance) or `mailer.deliver(..., kind="<key>")`.
(4) Run `pytest backend/tests/test_email_registry.py`: without step 2 it fails, naming the file and the line. (5) The page « E-mails » of the back office shows it
with no further change; if Supabase sends it, `sender="supabase"` (preview only) and the template goes in `supabase/templates/`.

Job kinds: `crawl` (the chosen addresses of a brand, then compare),
`match`, `index` (fill in embeddings, mirror hashes and thumbnails —
queued after every upload, also backfills older rows; an administrator can start it from Réglages > Général > Maintenance, `POST .../jobs/index`), `report`, `locate` (checks one
reference against every stored site image to find its copies and crops; see `MATCHING.md`), `check` (reads again only the pages a person gives, 50 at most, `POST .../jobs/check`: no sitemap, no link followed, no comparison, and no crawl run, since a run would stand for a read of the whole site). A page that answered with another page (a redirection; unless the organization turned on `report.conclude_redirected_pages` and the redirect is `clear`), failed, was blocked by robots.txt or whose read did not end is never counted as gone, and the job says how many were left out. A check counts once a full read of the site has finished; deploy the worker before the web process, so a page created after the migration always records when its read started.

## Organizations and brands

An organization is a client; it holds brands. A brand owns a library and
one or more sites (typically one per market: gamme-or.example/us, /fr...),
and its references are only ever compared with images read on its own
sites. Exclusions and reports are per brand (the job queue runs one job per organization); settings and
memberships per organization. Product routes live under
`/api/orgs/{org_id}/brands/{brand_id}/...`, the interface under
`/o/{org}/b/{brand}/...` (English since October 2026; the old French addresses
redirect, see `frontend/src/lib/paths.ts`).

**Scope of an address (AXE-635, `crawl.same_site`).** An address with a path reads only the pages under that path, on whole
segments: `/en-us/` takes `/en-us` and `/en-us/a`, never `/en-usa/` or `/fr/`; the query and doubled slashes change nothing; an address
without a path reads the whole domain. It holds for the start page, the sitemap addresses (the sitemap of the domain is still read, only
the addresses under the path are kept, and `sitemap_urls` counts those), the links followed and a page check. Images have no path limit:
only the page that shows them counts. A page of the path that redirects to another path of the same host (`/en-us/` to `/fr/`) is not
read further (no image, no link) and the job says so (`pages_left_scope`). Nothing already read outside the path is deleted; it just
leaves the next reads. Adding an address that contains another address of the brand, or is contained by one, answers `warning` (not a
refusal). **A wider address leaves the pages of a narrower one to it** (`crawl.narrower_addresses`, passed by the worker as `exclude`):
the read of `https://ex.com/` does not read `/en-us/…` when the brand has the address `/en-us/`, neither from the sitemap nor from a
link, so a page is read, and counted in the month's pages, once (`pages_excluded` and `excluded_addresses` in the run's metrics). The
copies the wider address kept from before are left in place, never read again, and ignored by the presence (`_pages`: a page that a
more precise address of the brand has too) and by the report (`report.owner_finder`). A read is judged against the earlier reads of
the same scope only (`record_read_health` compares `excluded_addresses`): leaving the markets out makes it see fewer images without
being broken. The
page « Sites et lectures » shows « Limitée à /en-us/ » on such an address. Out of scope: excluding paths, several paths per address.
**Changing an address** (« Modifier l'adresse » in « Sites et lectures », `PUT .../sites/{site_id}` with `url` and `label`; without
`url` only the label changes): the same checks as adding one (http(s), `netguard`, normalised), 409 when another address of the
organization already has it, 409 while a `crawl` or `check` of the brand waits or runs, and the same `warning` on an overlap. The site keeps
its identifier, pages, images, matches and decisions: the next read starts from the new address, and what it no longer covers is just not
read again (« not read again », never « gone », like a path narrowed above). Traced `site.update` with `url_changed` (never the address).

## Pipeline

```
 reference upload ──▶ hashes + mirror hashes + thumbnail ──▶ index job: CLIP embedding
                                                                   │
 site URL ──▶ crawl: sitemaps (robots.txt Sitemap:, gzip) + internal links
              Chromium pages in parallel, cookie banners / age gates dismissed,
              images blocked in the browser (the DOM already lists them)
              ──▶ images downloaded through netguard, size-capped
              ──▶ same bytes seen before? reuse · too small? skip and remember
              ──▶ hashes + thumbnail + CLIP (batched) ──▶ stored
                                                                   │
                                                          match (incremental)
                                                                   │
                                  review in the interface ──▶ report (without false positives)
```

## One pipeline, two stores

`crawl.crawl_site` and `match.run_matching` don't know where data lives.
They talk to a store:

| Interface | CLI (SQLite + local disk) | Hosted (Postgres + Supabase Storage) |
|---|---|---|
| `crawl.CrawlStore` | `db.LocalStore` | `cloud.store.CloudCrawlStore` |
| `match.MatchStore` | `db.LocalStore` | `cloud.store.CloudMatchStore` |

Grouping matches by reference, collapsing CDN variants, the dashboard
numbers and the report itself are pure functions over plain dicts in
`report.py`, used by the API, the worker and the CLI alike.

## Module map

| Module | Responsibility |
|---|---|
| `config.py` | `config.yaml` into typed dataclasses; per-organization overrides (whitelisted, validated, capped). |
| `netguard.py` | Refuses any outbound request to a non-public address (private ranges, loopback, link-local/metadata, CGNAT), per redirect hop, in httpx and in the browser. Size-capped reads. |
| `fetch.py` | Download (through netguard), decompression-bomb-safe decoding, size filter, hashes, thumbnail. |
| `crawl.py` | URL canonicalization, HTML/sitemap parsing (pure), overlay dismissal, the async crawler. |
| `match.py` | Hashes, CLIP (batched), pure classification, the vectorized comparison kernel, incremental orchestration, calibration sweeps. |
| `variants.py`, `cloud/variants.py` | Groups the crops and resizes of one site photo (CLIP candidates, keypoint check, union into `variant_group`); the worker runs it after each comparison. `cloud/splits.py`: an administrator takes a version out of its group by hand (`site_images.variants_split_at`, migration 20261030000046); the grouping then leaves that image alone. |
| `cloud/downloads.py` | Downloading a library image at a chosen size (AXE-677): `choices` (the sizes offered, from the row alone, never an enlargement), `resized` (the file made, LANCZOS, format, profile and transparency kept), `download_name`. Nothing is stored. |
| `cloud/locate.py` | The `locate` job's database side: reads the brand's stored images, runs `verify.locate`, replaces the reference's `reference_locations`. |
| `labels.py`, `cloud/labels.py` | Labels learned from examples a person chose: the score of an image for a label is the mean similarity of its 3 closest examples (CLIP). Types (one per image) take the best score; content labels (several) pass a threshold. Proposals are computed from the embeddings when asked, nothing is stored but the decisions. |
| `packshots.py`, `cloud/packshots.py` | Is an image a product alone on a plain background? CLIP product probability (precomputed descriptions, `resources/packshot_text.npz`) AND a flat border measured on the pixels (`edge_uniformity`, kept in `site_images.bg_uniform` when a crawl reads the image, by the `index` job for older ones). A brand that turns `detect_packshots` on gets a Packshots tab in "Images en ligne" and "À qualifier" leaves them out; the comparison does not (`set_aside_ids` is the logos'). Everything answers "off" until migration 20261030000044 is applied (`has_columns`). See `MATCHING.md`. |
| `cloud/packshot_feedback.py` | What the Nyra team says about the packshot detector, image by image ("c'est / ce n'est pas un packshot"), kept with the two measures and thresholds of the moment (table `packshot_feedback`, migration 20261030000045; answers "off" without it). Platform admins only; since AXE-680 the latest answer on a file also decides whether it is a packshot (`decided`, read by `cloud/packshots.ids`); `nyra packshots-feedback` and `GET .../packshots/feedback` read it back (false positives and negatives, precision and recall with the number of images). See `MATCHING.md`. |
| `logos.py`, `cloud/logos.py` | Is a whole image a logo? CLIP zero-shot on the stored embeddings against precomputed descriptions (`resources/logo_text.npz`); the cloud side scores the site images, says which are set aside (setting on, score above the threshold, not put back) and puts one back. The comparison, "Droits non vérifiés" and the search for a reference's copies leave those images out; see `MATCHING.md`. |
| `refs.py` | `RefSource` (CSV + folder today, a DAM export later), strict expiry-date parsing, reference features. |
| `report.py` | Grouping, dashboard numbers, report HTML/CSV. |
| `db.py` | SQLite schema and `LocalStore` for the CLI. |
| `cloud/api.py` | The web process: `CloudSettings` and `create_app`, which wires the modules below in a fixed order (middleware, `/assets`, API routes, then the catch-all page). |
| `cloud/routes/common.py` | What the route modules share: the request context (`Ctx`), the auth and brand dependencies, small helpers. |
| `cloud/audit.py` | The activity log (`audit_log`): `record` (called by each route that changes something, in the transaction of the change), `events` (reading, filtered and bounded), `purge` (12 months, batches). |
| `cloud/offboarding.py` | A client leaving: `delete_organization` (files, rows, accounts, trace) and `export_organization` (CSV, originals, manifest), behind `nyra cloud-delete-org` / `cloud-export-org`. Operator only, no route. |
| `cloud/routes/` (`session`, `audit`, `brands`, `members`, `library`, `collections`, `labels`, `occurrences`, `jobs`, `matches`, `site_images`, `logos`, `reports_settings`, `schedule_settings`, `notifications`, `staff_emails`) | The API routes, one module per domain, each exposing a `router`. |
| `cloud/routes/interface.py` | The built interface (single-page app), gzip and security headers, error handlers. |
| `cloud/retention.py` | How long the images read on the sites are kept (AXE-533): once a day the worker deletes the working copy of an image not seen for two months, unless it matches a visual, was judged or located, or its site was not read in the window; the row, hashes, embedding and thumbnail stay, and an image that returns is read again. Traced in the audit log (`images.purge`). Policy and limits in `COUTS_PRODUCTION.md`. |
| `cloud/presence.py` | Where a visual is still online, page by page: `still` (seen by the last finished read of the site), `gone` (the page was read again with success and the image was not on it), `unknown` (the page was not read again, or not since `image_pages.last_seen` and `pages.links_tracked` exist). Counts per site version and section (the *rubrique*: the first segment of the page's path below the path of its version, `/collections` for `/fr/collections/x` on `https://ex.com/fr`, `_rubric_path`, the same rule as `report.rubric_of`), and the pages; `GET .../visuals/{reference_id}/presence`. Rows and links are never deleted when they disappear from a site, so nothing is stored: the state comes from the dates. (Only the working copy of an image not seen for two months is deleted from Storage, `cloud/retention.py`, AXE-533: its row, hashes, embedding, dates and thumbnail stay.) While the last finished read of a site is **suspect** (`crawl_runs.suspect`, set when the read ends, see `MATCHING.md`), no page of it is `gone`. `replaced_references` lists the visuals replaced, which the home screen and the report leave out of "expired and online". |
| `cloud/worker.py` | The job runner. |
| `cloud/jobs.py` | The queue (enqueue, claim, heartbeat, cancel, reap). |
| `cloud/schedule.py` | The monthly read (`brand_schedules`): `is_due` (pure), `enable` / `disable`, `enqueue_due` (called by the worker every 5 minutes), the `NYRA_SCHEDULER` switch. |
| `cloud/email_registry.py` | Every e-mail of the product with a sample of invented data (preview and test mail of the back office), and the `kind` every `mailer` call must name. |
| `cloud/email_layout.py` | The one layout of Nyra's e-mails: blocks (`Paragraph`, `Stats`, `Brand`...) to `(html, text)`, escaped, dark mode, under 90 KB. |
| `cloud/digest.py` | The monthly e-mail (`monthly_digests`): `gather` (reads), `build` (pure: subject, HTML, text), `due_orgs` / `is_ready` (when), `claim` (atomic), `run` (called by the worker right after `enqueue_due`). |
| `cloud/store.py` | Postgres + Storage behind the store interfaces. |
| `cloud/db.py` | Pooled Postgres access, one query per screen (no N+1). |
| `cloud/storage.py` | Supabase Storage; signs URLs in batches and remembers a bounded number of them, so an image keeps the same URL while it is valid. |
| `cloud/auth.py` | JWT verification (HS256 or JWKS) and membership/role checks. |
| `cloud/ratelimit.py` | Limitation de débit de l'API : un seau à jetons par utilisateur vérifié, lectures et écritures séparées (429 + `Retry-After`), branchée comme dépendance de toute l'application ; les contrôles de santé n'y sont jamais soumis. Valeurs : `NYRA_RATE_READ_PER_MIN` (300), `NYRA_RATE_WRITE_PER_MIN` (120). Les seaux sont en mémoire du processus (`memory`, défaut) ou dans Postgres (`NYRA_RATE_BACKEND=database`, table `rate_buckets`, partagés entre processus web, repli sur la mémoire si la base ne répond pas : `DEPLOYMENT.md`). |
| `cloud/usage.py` | Quotas and usage per organization: the counters (`usage_counters`, added to by the worker), the usage against the limits of `config.QuotaConfig` (the Nyra team overrides them per organization), the refusal sentences (`check`) and the day's e-mail allowance (`claim_email`). |
| `cloud/insights.py` | Statistics for the Statistiques page and the back office, from the `insights` views. |
| `observability.py` | JSON logs tagged with the job in progress, optional Sentry. |

## Security model

- **No public sign-up.** Organizations are provisioned with the CLI;
  people join by invitation. Disable "Allow new users to sign up" in the
  Supabase dashboard too, or anyone holding the public anon key can still
  create an (organization-less, powerless) account.
- **A platform admin opens every client's space without being a member** (AXE-573). `member_dep` and `admin_dep`
  (`cloud/routes/common.py`, the two dependencies of every `/api/orgs/{org_id}/...` route) give a platform admin
  (`platform_staff`) the role `admin` of the organization in the URL (404 if it does not exist), with `Member.staff`
  set and **no `memberships` row**: the client's team, its seats, the monthly e-mail and the notification settings
  (`GET /me/notifications` answers « not eligible », nothing to set) never see them. The brand must still belong to the
  organization of the path (`_scope_for`: 404 otherwise), so access never goes from one client to another; anyone who
  is not a platform admin keeps their own membership and role (403 otherwise). *Traces:* a platform admin who is not a
  member of the organization writes their actions in `audit_log` with `by_staff` (computed by `audit.record`): the
  organization's log (`GET /api/orgs/{org_id}/audit`, and the Supabase read policy) leaves them out, the back office's
  (`GET /api/staff/organizations/{org_id}/audit`) shows them; a job they start is named « l'équipe Nyra » to the client,
  never by address (`jobs.holder`); the end-of-contract export (`offboarding`) names them « équipe Nyra » and leaves their journal rows out. *Decision (AXE-583): the Nyra team uses the platform access, not a membership.* A platform admin is not in a client's team (no `memberships` row): they
  would show on its team page, count as a seat and write visible journal rows. One rule, no special case. The accounts that were members before AXE-573 (or for a test) are taken out with
  `nyra cloud-staff-memberships` (it lists them; `--apply` removes them, `--keep EMAIL` leaves someone in on purpose, and an organization whose only administrators are platform admins is
  left alone, so nobody is locked out). Nothing prevents inviting one later: that is a deliberate decision to have them in the team, and then they are a member like any other (their rows are visible). *Interface:* the back
  office's « Ouvrir l'espace » links to `/o/<slug>`; `OrgShell` asks `GET /api/staff/organizations/open/{slug}` when the
  slug is not among the caller's organizations (`staff_view: true`), and a banner says whose space it is. Tests:
  `test_isolation.py` (`test_a_platform_admin_*`).
- **« Voir en tant que » (AXE-634, `_staff_member` in `cloud/routes/common.py`, `frontend/src/lib/viewAs.ts`).** A platform admin who opens a
  client's space may see it as `admin` or as `client`: the interface sends `X-Nyra-View-As` and `member_dep` / `admin_dep` then give a
  `Member` with that role (and `view_as` set), so a client gets the real 403s on the administrators' routes. The header is read **only after
  the caller is known to be a platform admin**; for anyone else it is ignored without an error (an administrator or a client who sends it
  keeps their own role, and it opens no other organization). As a client the space is **read-only** (a 403 « Lecture seule » on any method
  but GET, HEAD and OPTIONS) unless `X-Nyra-View-Write: 1` (the « Autoriser les actions » box): a client's decisions would otherwise be
  written in the team's name. The token, the team's own routes (`/api/staff/*`, which do not go through `member_dep`), the members, the
  monthly e-mail and the quotas are untouched. Every audit row of an action done under a borrowed role carries `view_as` (`seen_as`), and
  stays `by_staff`, so the client's journal still shows nothing. The choice is kept for the tab (`sessionStorage`) and dropped when the
  person leaves the organization (`OrgShell`); the interface also drops the team's own settings (`platformAdmin` false) under a chosen role.
  Tests: `test_a_platform_admin_sees_the_space_as_the_role_they_choose`, `test_a_header_gives_nobody_else_another_role` (backend),
  `check:viewas` (interface). Out of scope: seeing a particular person's data as they do.
- **The browser writes nothing to the database or to Storage** (AXE-625). `frontend/src` has no `supabase.from`, `rpc` or `storage` call;
  the Supabase session only signs in. Every write goes through `/api`, where the backend (service role or owner, which bypass RLS) checks
  the role, the quotas and the organization and writes `audit_log`. The `authenticated` role therefore has **no write policy and no
  `INSERT`/`UPDATE`/`DELETE` right** (migration `20261028000041`): someone who calls PostgREST or Storage by hand with their session can
  read what their organization may read, and nothing else. A new table gets reads only (a `SELECT` policy by `org_id`); if the browser ever
  has to write directly, it needs a function that checks quotas and traces, not a write policy. Tests: `test_rls_writes.py`.
- **Where an author is kept, and what a client sees of a platform admin who is not a member** (audit AXE-584, 28 October 2026;
  `test_nothing_the_client_reads_names_the_platform_admin_who_acted_in_its_space` writes the author as them everywhere, then reads
  every route below as a client and as an administrator and looks for the address and the identifier in bodies and headers):

  | Where | Column | What a client sees |
  |---|---|---|
  | Journal | `audit_log.user_id`, `by_staff` | Nothing: their rows are left out (`NOT by_staff`) |
  | Jobs (`/jobs`, `/jobs/current`, `/overview`, the answer of a start or a cancel) | `jobs.created_by` | Nothing since AXE-584 (the identifier used to go out in every job; `jobs._row` drops it, only the worker's `claim` keeps it) |
  | Job holding the queue, 409 sentence | `jobs.created_by` | « l'équipe Nyra » (`jobs.holder`); an administrator sees an ordinary author's address, a client « un membre de l'équipe » |
  | Decisions, exclusions, labels, page marks, scans, reports, brand | `reviews.reviewed_by`, `excluded_hashes.created_by`, `image_labels.created_by`, `page_replacements.marked_by`, `crawl_runs.triggered_by`, `reports.generated_by`, `brands.created_by` | Not read by any client route (the routes list the data without its author); `brands.created_by` is in the back office only |
  | End-of-contract export | the same columns | « équipe Nyra », their journal rows left out (`offboarding`) |
  | Team page, monthly e-mail | `memberships` | They have no row, so they are neither listed nor written to |

  Not covered by the test: the labels routes (they answered 404 in the test organization) and the e-mails other than the monthly one.
- **Every route** under `/api/orgs/{org_id}` verifies the JWT locally and
  the caller's membership (or the platform admin's reach, above); brand routes then check the brand belongs to
  that organization. Admin-only routes (brands, sites, library, crawls,
  settings, reports) check the role. Reviews are open to every member and
  are checked against the brand's own matches.
- **Who did what is kept** (`audit_log`, 12 months). Each route that changes something
  writes a row itself (`scope.audit(conn, "library.delete", …)`), on the connection of the change:
  both commit or neither does, so an action never happens without its trace and a failing trace
  is an error the person sees, not a silent gap. Explicit calls rather than a middleware on the
  verbs: a middleware runs after the response is built (it cannot cancel the action) and knows a
  URL, not "this image was ignored". `backend/tests/test_audit.py` enumerates every route that
  changes something and fails for one that does not audit (or is not on a short, justified list), so
  a future route cannot forget. A row holds identifiers and counters, never content (`record` refuses a
  long text, a list, a file name). Read by the organization's admins (`GET /api/orgs/{org_id}/audit`) and
  by the Nyra team (`GET /api/staff/organizations/{org_id}/audit`).
- **Data leaves or goes only by operator command**: `nyra cloud-export-org` and `cloud-delete-org`
  (exact name to type, `--dry-run`, trace in the logs and `deleted_organizations`); no route does either.
  The cascade covering every table is checked on the catalog by a test. Backups of Storage and
  restoration are a procedure (`DEPLOYMENT.md`), not code.
- **The backend uses the service role**, which bypasses RLS; every query
  filters on `org_id` itself. RLS policies are the safety net for any
  other access path.
- **A test looks for the holes** (`backend/tests/test_isolation.py`): two organizations, each with
  data of every kind, and every route of the application called as an admin and as a client
  with (1) the organization of B, (2) the brand of B under the caller's organization, (3) the
  caller's brand with identifiers of B in the path, the body or the query, (4) the caller's own
  valid identifiers (the handler really runs and answers 200, so a 404 or a 422 cannot pass for
  isolation) and (5) mixed calls (a resource of the caller and one of B). No answer may be a 5xx or
  carry data of B (body and headers); no row of B may change (tables with or without `org_id`); no row of the caller
  may point to B; a call made only of B's identifiers leaves the caller's data alone. **Adding a
  route**: the test finds it by itself; give it a case in `BODIES` (a valid body or query for a
  tenant) if it takes a body or an identifier in its query, or list it in `PUBLIC` / `USER_LEVEL`
  with the reason it needs no organization check. A route left out fails the test. Limits: it
  catches a filter that is missing where B's data or identifiers can reach, not every possible
  flaw (a query nobody calls with B's data, a leak that needs a particular row); the `/api/staff/*`
  routes are only checked to refuse members (their nominal behaviour is in `test_cloud_api.py`);
  Storage's RLS policies are never exercised, the backend signs with the service role; the
  Supabase side of invitations is stubbed.
- **Storage paths** start with the organization (`{org_id}/...`, references
  `{org_id}/{brand_id}/...`); a file name is folded to one segment (`safe_key`) and
  only looked up among the brand's own references, so a name or a path of another
  organization gives nothing.
- **Members are reviewed by hand** (the test cannot see a stale or wrong
  account): Back office > Comptes lists the administrators of every
  organization, since when and their last sign-in (see DEPLOYMENT.md, "Reviewing
  the members").
- **Crawling is SSRF-guarded** (`netguard`), page counts are capped
  (`crawl.max_pages_limit`), downloads and uploads are size- and
  pixel-capped.
- **Quotas per organization** (`quota` in `config.yaml`, `cloud/usage.py`): pages read per month (a read stops at
  what is left, a new one is refused), brands, addresses, library, storage, members, invitations per day. Set by the
  Nyra team only. The settings sections Détection, Usage and Lecture des sites are for platform admins only (`platformOnly` in `Settings.tsx`): an organization's administrators do not see them, and an address `?section=usage` lands on Général. This hides them from the interface; the settings routes still answer an administrator of the organization (an organization's own overrides are validated when read, see `with_overrides`). The client learns it is near a limit from the message of the refusal and the end of a read.
- **Reads in the interface are the Nyra team's** (AXE-683, `platformAdmin` of `useOrg`, false under « Voir en tant que »). For anyone else: no « Sites et lectures » entry (its address, `scans`, sends them to the dashboard), no « Relire les sites » (dashboard, « Visuels à remplacer », page of a visual), no « Vérifier » on a page, no « Arrêter » on a task's toast, and in Réglages > Général neither « Lecture mensuelle automatique » nor « Maintenance » (hidden, not removed). A client sees no history of the reads either; following a read in progress stays (`jobs/current`). The addresses of the sites are managed there too, so only the team adds or removes one from the interface (the address routes themselves still answer an administrator of the organization). Hidden, never greyed: the server refuses the same actions with a 403 (AXE-682).
- **Headers:** CSP (no inline scripts, only the Supabase origin for
  connect/img, plus the Sentry ingest origin in connect when
  `SENTRY_BROWSER_DSN` is set and valid), `X-Frame-Options: DENY`, `nosniff`,
  strict referrer.
- **Static files:** `/assets/*` (content-hashed by Vite) is served
  `Cache-Control: public, max-age=31536000, immutable`; `index.html` is
  `no-cache`. Responses over 1 KB are gzipped.

## Why it's built this way

**Two-level matching.** Perceptual hashes are microseconds per pair and
catch the common case (same image re-encoded, resized, flipped). CLIP
catches crops and overlays but is costlier and softer, so it only
decides pairs the hashes didn't. See `MATCHING.md`.

**Jobs in Postgres, not in memory.** A restart loses nothing, several web
instances can sit behind a load balancer, the worker scales on its own,
and history (`jobs`, `crawl_runs`) is queryable.

**Thumbnails stored next to originals.** Lists and reports never load a
full-size image; the browser gets short-lived signed URLs, signed in one
request per list. The library list returns metadata only and signs nothing;
the interface asks `POST .../library/thumbs` for the thumbnails of the cards on
screen (200 names at most per call, 100 sent by the interface: thumbnail, else working image, else
original), and `GET .../library/{filename}/url` for an original when the edit
modal opens. Signed URLs are remembered per organization (bounded) and handed
out again only while they have at least 40 minutes left, so a browser keeps an
image in its cache and never holds an expired link. The same response carries the collections; the folder tree, its counts and the search (every word must match a name, tag, collection path or credit; a search ignores the folder being viewed) are computed in the browser. Ceiling: metadata for about
10,000 references in one response; beyond that, filter and paginate on the
server.

**Downloading a visual at a chosen size (AXE-677, `cloud/downloads.py`, `routes/library.py`).** `GET .../library/{filename}/downloads` lists the sizes from the row alone (`width`, `height`, `byte_size`; nothing is read from Storage): « Original » first, then « Grand » (2000 px on the long side), « Moyen » (1200) and « Web » (800), each only when smaller than the original, with its dimensions in pixels; the original's weight is known, the others' is not (not announced). **« Original » is the stored file**, which is at most `STORED_SIDE` (2048) px on its long side (a bigger upload was reduced on arrival, `fetch.make_stored_original`), so a 4000 × 6000 upload offers 1365 × 2048 as its largest: the bigger pixels are not kept. `GET .../library/{filename}/download?size=` answers an attachment: the original byte for byte, or a smaller size cut now from the stored file (LANCZOS; JPEG at quality 90, optimized and progressive; PNG optimized with its transparency; WebP; the colour profile and the orientation kept; any other format as PNG) and kept nowhere: no column, no table, no copy in Storage. *Memory:* the conversion takes the same place as an upload's (`heavy_image`) but waits `DOWNLOAD_WAIT_SECONDS` (5) at most and answers 503 rather than queueing; the decoded size is capped by `upload_pixel_limit` (a JPEG above it is decoded smaller, any other format is refused with 422). *Answers:* 400 for a size not offered, 404 for an unknown visual or an original no longer in Storage, 502 when Storage does not answer. Every member of the organization may download (the route is `brand_member_dep`, as the thumbnails'); the call writes `library.download` (`count`, `size`, never the name). The interface offers it in the sheet of a visual (`pages/library/DownloadMenu.tsx`); the file is read with the session's token (`api.file`) and handed to the browser as a blob.

**Several visuals in one ZIP (AXE-678, `POST .../library/zip`, `routes/library.py`).** Body `{filenames, size}`: the same size for the whole batch, a key of the single download (`original`, `large`, `medium`, `web`); an image smaller than that size goes out as it is (never enlarged). Every member may ask (`brand_member_dep`). *Refused whole, before anything is made:* no name (400), a size not offered (400), more than `MAX_ZIP_FILES` (50) names or more than `MAX_ZIP_BYTES` (200 Mo) of originals announced (`byte_size`; 413 « téléchargez en deux fois »), a name that is not this brand's own (404, the same answer for another brand's, so nothing tells them apart), another archive of the same person already being prepared (409, not 429: the interface replays a 429). *Streamed:* the answer is a `StreamingResponse` of `zipfile` writing to a sink (`_Sink`), entries stored not compressed, each image read, converted (the `heavy_image` place, waited `ZIP_WAIT_SECONDS` at most) and written before the next is touched: one image in memory, never the archive, and nothing is written to the database or Storage. An image that cannot be made (original purged, Storage down, too many pixels, no place in time) is left out and listed in `LISEZ-MOI.txt` at the end; the others are sent. Names in the archive come from `download_name` and are made unique without case (`a_800w.jpg`, `a_800w (1).jpg`). *One archive at a time per person:* `_ZIPS` (process memory, one entry per person, freed when the stream ends or is dropped, forgotten after `ZIP_LOCK_SECONDS`); with several web processes a person could run one per process. *Audit:* one `library.download` row with `count` and `size`, never the names (written before the stream starts: a batch the person cancels is counted). *Interface:* « Actions > Télécharger… » of the selection header (`pages/library/ZipDialog.tsx`): one size for the batch, the 50-visual limit said before the wait, « Préparation du fichier… » with « Annuler le téléchargement » (the request is aborted; the server stops at the next image and frees the person's place once its generator is collected, so an immediate retry can still get the 409). The file is read as a blob in the browser, so an archive weighs its size in the tab's memory: this is why the 200 Mo ceiling exists. *Limits:* no progress is known (no length announced); under « Voir en tant que » client the call is refused like any POST (read-only mode), since it writes a trace. The memory of one image is the `heavy_image` bound; it was not measured with Pillow's own allocations (a 50-image batch of synthetic photos peaked at 0.5 Mo of Python memory, tracemalloc), to be measured on the Droplet with real TIFF-sized originals.

**One page for every image read ("Images en ligne").** Tabs: `qualify` (matches nothing in the library, not ignored, and not a logo when the brand sets them aside), `found` (a visual of the library is in it), `logos` (every recognised logo), `ignored` (exclusions) and `all`. `GET .../site-images?view=` returns one tab, `limit` entries from the start, narrowed by `site` and `q`, with the totals of every tab; only the thumbnails of the entries returned are signed. The entries are grouped one per photo (same bytes under several addresses, crops of one photo), in `routes/common.py` (`online_images`).

**Addresses of the library (AXE-633, `pages/library/address.ts`).** The folder being looked at and the visual whose sheet is open are in the address: `/o/<org>/b/<brand>/library?collection=<id>` (`none` for the unfiled ones, nothing for the whole library) and `?visual=<id>`. Identifiers only, never names: renaming or moving a collection breaks no link, and nothing signed or named is in a link. Choosing a folder or opening a sheet adds an entry to the history (« Retour » goes back), closing a sheet replaces it. A link to a collection or a visual that is gone (or of another brand: the lists are the brand's own, so it is « gone » too, saying nothing about the other one) shows the whole library with « Cette collection n'existe plus » / « Ce visuel n'existe plus ». « Copier le lien » is on the sheet and on each card. A visitor who is signed out is sent to `/login` with the page asked for and comes back to it after signing in (`paths.returnPath`: only a page of an organization of this app, never another site). The folder used to be kept in the browser tab's session storage; it no longer is. Search, filters and sort are not in the address. No decorative slug (`…/c/<id>/printemps`): not needed to find anything. Tests: `npm run check:address`.

**"À traiter" is the triage of matches.** `report._collapse_hits` merges, for one reference, the files of one photo: same bytes under several addresses, and the crops and resizes already grouped (`variant_group`). A hit carries `photo_key`, `file_count` and `versions` (the site versions it is on); its decision is the common one, or none while the files are not all decided alike. The interface (`pages/review/rows.ts`) puts one row per `photo_key` under the first reference that matches it, with how sure the match is, and two decisions: « C'est bien lui » (`retenu`: the visual is then to be replaced, see « Visuels à remplacer ») and « Faux positif » (`ecarte`). `traite` is the manual step « J'ai remplacé », taken on the page of a visual. **Checking removals.** A photo marked « Remplacé » (`traite`) carries `removal`, shown on the page of a visual, from the last finished read of each site (`report._removal`, columns of `db.match_rows`): `online` (a file was seen again since the mark: `site_images.last_seen` at or after the read's start), `pending` (a site was not read since the mark), `unread` (a page that showed it was not read again: `pages.crawled_at` before the read's start), `gone` (every page read again, nothing seen). Nothing is stored: the images and pages are never deleted when they disappear from a site, so the answer is worked out from the dates. « Relire les sites » is a full read (`POST .../jobs/crawl`, `fresh`, as many pages as allowed): a read that resumed leaves the old pages `unread`, never `gone`.

**A suspect read.** When a full read ends, the worker stores its health on the run (`crawl.read_health`, `suspect_reason`: no page read, too many errors, or fewer than 70 % of the known images seen again) and `GET .../visuals` and `.../presence` say which sites are suspect; the interface shows « La dernière lecture de ce site semble incomplète : rien n'a été marqué retiré ». `report._removal` reads `suspect` in that case, never `gone`. A consent wall that stays after the overlays are closed is recorded on the page (`CONSENT_WALL`), never `gone`.

**Where a redirected page ended (AXE-641, migration `20261029000043`, `crawl.redirect_kind`).** A page that answered with another page is still recorded as such (status 302, never « gone »), and now keeps where it ended: `pages.redirect_url`, `redirect_hops` (HTTP redirects, 0 for a script or a meta tag), `redirect_status` (the target's, -1 under a consent wall) and `redirect_kind`: `clear` (permanent 301/308 to another page of the same section, read with success), `temporary` (302/303/307), `script`, `home` (a deleted page often goes there: ambiguous), `other_section` (outside the address's path or in another first segment: `/en-us/` to `/fr/`), `other_site`, `barrier` (consent wall, login, age or country page) and `error`. The columns are written at every read, so a page that stops redirecting loses them. The page of a visual shows « Redirigée vers … » (`GET .../visuals/{id}/presence` gives `redirect_url`, `redirect_hops`, `redirect_kind`). **By itself this changes no state**; the rule that uses it is `report.conclude_redirected_pages` (organization, off by default, see `MATCHING.md`): when on, a `clear` redirect reads like any page (`still` if the visual is on the target, `gone` if not) and every other kind stays unknown, with the kind to say why (`presence.pages` gives `redirect_kind`, the route `redirects_concluded`). The worker runs without the migration (one warning an hour, the page recorded as before) and the presence queries check once whether the columns exist (`presence.has_redirect_columns`), so they run before it too (reading them through `to_jsonb` cost 20 times more on 15,000 pages).

**The page of a visual** (`/visuals/<reference id>`, `pages/VisualPage.tsx`, `pages/visual/`) shows, from `GET .../visuals/{reference_id}/presence` (`cloud/presence.py`): how many pages still show the visual at the last read, per site version and section, the pages (`still`, `gone`, `unknown`) 50 at a time, and its photos. It opens from « Visuels à remplacer » and from the panel of « À traiter » (« Voir où il est en ligne »); the way back goes where the person came from. The figures follow the last finished read of each site: a read that resumed leaves pages `unknown`, never `gone`.

**The report: one line per visual and page, arranged by version, rubrique and page (AXE-861, `report.py`, `templates/report.html.j2`).** The unit is a visual on a page. `report.page_state` (pure, one rule for the report, the dashboard, the library and the monthly e-mail) gives, from the rights (`rights_status`; thresholds `SOON_DAYS` 30 and `LATER_DAYS` 90, the day itself included), the presence on that page and what a person decided, a status and an action: « À retirer », « Expire dans N j », « À vérifier », « Rien à faire ». A visual a person dismissed or marked removed, a replaced one (`replaced_references`) and one no longer on the page are never « à retirer »; an unknown presence (page not read again, a redirect, a suspect read) does not hide an expired visual and is never shown « Retiré ». `cloud/presence.page_states` reads every (reference, page) of the brand in ONE query for the report (state, read date, redirect kind); `report.page_rows` turns the grouped matches into one row per visual and page, with its section (`remove`, `soon`, `check`, `done`, `other`) and its site version (`site_id`). **The HTML is arranged by place** (`report.by_place`): site versions in their order, then rubriques (`rubric_of`; « / (accueil) » first, then alphabetical, so a reader finds theirs and two reports compare), then pages (alphabetical), each page with its images to remove, expiring and to check, **each image once, as the site shows it** (`_one_per_photo`: the files of one photo and the visuals it matches make one thumbnail, under its most urgent visual, « + N autres visuels » for the rest; the library's thumbnail only when the site's cannot be read); `done` and `other` stay in the CSV only, which keeps one row per visual and page. Its first page lists « À traiter d'abord » (the rubriques with the most expired, `priorities`, 8 at most) and a contents table with every version and rubrique, and says at the top which sites' last read looks suspect (`provenance["suspect_sites"]`, set by the worker). **A page belongs to the most precise address that covers it** (`report.owner_finder`): when the address of the whole domain (INT, `https://ex.com/`) also reads `/en-us/…`, those pages go to the address `/en-us/` (US), never to a rubrique « /en-us » of INT, and a report of INT alone leaves them out; the reads themselves are unchanged (the whole domain still reads them, see the `warning` when an address contains another). **What a report covers** is chosen when it is asked for (`POST .../reports`): `site_ids` (the versions; none means all, an unknown one is a 400) and `include` (`expired`, `soon`, `check`, `unreferenced`; `report.INCLUDE`), kept in `stats.scope` and shown in the list. `unreferenced` adds the images of « Images en ligne › À qualifier » (`unreferenced_images`, the same rule as the tab) on their pages, all of them, in the report and its PDF (no CSV of them), and an image on more than 10 pages (`EVERYWHERE_PAGES`: a banner, a footer; past 20 pages the database only sends a sample of them) once per version under « Sur de nombreuses pages ». Under each thumbnail, its expiry: « Expiré depuis N j », « Expire dans N j » up to 90 days, then « 90+ » and « 365+ » (the visuals to check too, never a score); an image not in the library says « Date d'expiration non renseignée ». **In French or English** (`lang`, chosen when it is asked for, kept in `stats.scope`): the words of the HTML and the PDF are in `report_text.py`, one dictionary per language with the plural of each (no translation library); the texts made elsewhere in French (redirect reasons, « Page inconnue ») are translated there too, the description of the detection settings and the CSV files stay in French. **The PDF** (`nyra/pdf.py`): the worker prints `print_html` (the same report, with an invisible marker on each rubrique) with its Chromium in A4, reads on which sheet each marker fell (`pypdf`, letters only because the digits of a subset font do not always come back as text), writes those numbers in the contents and prints again; the footer says the organization and « page n / N ». A PDF that fails leaves the report without one, and the job says why (« Rapport prêt, sans PDF (…) »). Thumbnails are 160 px JPEG. A report reads thousands of thumbnails at once (8 at a time): the worker asks Storage again after a refusal or a dropped connection (`worker.thumb_loader`, 3 attempts), and one still unreadable leaves an empty square, counted in `stats.thumbs_missing`, said in the job's message and logged once with the first error. The PDF is listed in `stats.files` (no new column, no migration); `db.REPORT_PATHS` is the one list of a report's files, used when a brand is deleted and by the export of an organization, and `GET .../reports` signs them and keeps the paths out of `stats`. `matches.csv` has the same rows (visual, page, image address, rights, expiry, days left, presence, read date, decision, confidence, action, then credit, notes, score, level, `site_read_on`, `detection_settings`); `not_found.csv` is unchanged (a visual not found has no page). Each distinct thumbnail is written once, as a CSS class numbered in order of appearance, so the file stays self-contained and does not grow with the number of pages. The interface always asks for every deadline (`within_days` 3650); the route still accepts a narrower `within_days`, and a report made with one says so in its header. *The list (`GET .../reports`, `Reports.tsx`):* each report carries its figures (`expired_online`, `urgent_online`, `to_verify`, `not_found`), `site_read_on` (kept in `stats` when the report is made) and `stale`: a read of the brand's sites finished after the report was generated (`db.latest_read_finished`). Limits: `digest.gather` counts « à traiter » in SQL from the matches new since the last e-mail, so it is not the dashboard's figure and is only compared with it through the shared thresholds; the redirect reasons of the report are a copy of `lib/presence.ts`.

**« Visuels à remplacer »** (`/visuals`, `pages/Visuals.tsx`, `GET .../visuals`): the visuals a person confirmed (a photo decided « à retirer » or « retiré »; unlimited rights never), soonest expiry first, each with its pages `still` / `gone` / `unknown` (`cloud/presence.py`, every photo not set aside counts). A visual is **replaced** when it has pages, all were read again, and none shows it; a page that answers 404 or 410 counts as gone, a page not read again never does. The manual step is a mark on each page of the visual (`page_replacements`, one row per visual and page, `POST .../visuals/{reference_id}/replaced`, any member): it tells the person where they are, shown beside what the last read says only once the page was read again after the mark (`checked`: `pages.read_started_at` after `page_replacements.marked_at`): « Remplacée · confirmée » or « Marquée remplacée · encore en ligne » then, and « Remplacée · à vérifier » until then, and counted in the list (« N marquées remplacées »). It never makes a visual replaced by itself: only the reads do, so the list does not change when pages are marked. **One exception, a person's validation (AXE-641):** when the organization's `report.conclude_redirected_pages` is on, a page sent to the home page or a parent page (`redirect_kind = 'home'`, ambiguous) that a person marked replaced for the visual and that was read again after the mark reads like any page: « retirée » if the visual is not on the target, « encore en ligne » if it is. Every other ambiguous kind, a mark not yet checked and a rule that is off change nothing. « Visuels à remplacer » says, per visual, how many pages were sent elsewhere and are still unknown (`redirected`, by kind), so a redirect no longer blocks a visual in silence. The photo-level decision `traite` is no longer set by the interface. **Taking a visual off the list (the Nyra team only):** « Retirer des visuels » (`platformAdmin`) shows « Renvoyer dans « À traiter » » on each line; `POST .../visuals/{reference_id}/unconfirm` (`brand_staff_dep`) clears its `retenu` and `traite` decisions, so its photos are undecided again in « À traiter »; false positives (`ecarte`) stay set aside, the marks of pages replaced stay.

**Bounded jobs.** The index job reads its candidates in chunks (keyset on `id`,
so an image that can never be read cannot loop the job) and writes each batch
in one transaction; the back office totals are SQL aggregates and its brand
table is capped.

**Incremental matching.** A finished pass is remembered with a signature
of the thresholds and model; the next pass only compares what's new,
unless the signature changed.
