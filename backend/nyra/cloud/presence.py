"""Where a visual of the library is still online, page by page, from what the last finished read of each site saw.

For each page that shows a file matched to the reference (false positives left out):
`still`  the last read of the page (a full read of the site, or a check of that page alone) saw the image on it;
`gone`   the page was read again with success and the image was not on it, or the page itself is gone (404, 410);
`unknown` the page was not read again (its read began and did not end, a read that resumed, the page cap, an error, a consent wall that
         hid it) or has not been since page tracking exists (`pages.links_tracked`, `image_pages.last_seen`), or the last read of its site
         is suspect (`crawl_runs.suspect`: far fewer known images seen, or many errors): never taken for "gone".
A page that answered with another page (a redirection) is unknown too, unless the organization turned on `report.conclude_redirected_pages` and the
redirection is `clear` (`crawl.redirect_kind`: permanent, same section, target read with success): the images of the target are attached to the
page asked for, so it then reads like any page, "still" if the visual is on the target and "gone" if it is not. A page sent to the home page or a
parent page (`home`, ambiguous) reads that way only once a person marked it replaced for the visual and it was read again after the mark. Any other kind
stays unknown, and says why (`redirect_kind`); in the list of visuals (`visuals`) such a page is counted apart and never keeps a visual from being replaced.
Nothing is stored: the images and links are never deleted when they disappear from a site, so the state is worked out
from the dates of the last read. A check of one page counts once a full read of its site has finished, and a later full read that does not read the page
again sets it back to unknown. Every photo not set aside as a false positive counts, confirmed or not. Limits: an image
a read does not see on a page that loaded (loaded late by a script) reads as gone; the list of visuals (`by_visual`)
works out every page of the brand at once: measured 31 ms for 592 matches and 14,210 (reference, page) pairs, and it grows with
them, so a few hundred thousand pairs is where it needs a cache.
"""

from __future__ import annotations

import time
import uuid
from typing import Optional

import psycopg

from nyra.crawl import CONSENT_WALL

from .db import interrupted_sql

Row = dict
STATES = ("still", "gone", "unknown")
MAX_PAGES_PER_REQUEST = 100

# Whether migration 20261029000043 (the `pages.redirect_*` columns) is applied. Asked once: true for good once seen, false again after a minute, so
# the queries run before the migration too (the columns read as NULL and the rule concludes nothing). Reading them through `to_jsonb(p)` instead
# cost 20 times more on 15,000 pages. ponytail: shared by the process (that is the point); drop it, and read the columns, once 043 is applied everywhere.
_REDIRECT_COLUMNS = {"seen": False, "asked_at": float("-inf")}
_REDIRECT_COLUMNS_RECHECK_SECONDS = 60


def has_redirect_columns(conn: psycopg.Connection) -> bool:
    if not _REDIRECT_COLUMNS["seen"] and time.monotonic() - _REDIRECT_COLUMNS["asked_at"] > _REDIRECT_COLUMNS_RECHECK_SECONDS:
        _REDIRECT_COLUMNS["asked_at"] = time.monotonic()
        _REDIRECT_COLUMNS["seen"] = conn.execute(
            "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pages' AND column_name = 'redirect_kind') AS e"
        ).fetchone()["e"]
    return bool(_REDIRECT_COLUMNS["seen"])


def _rubric_path(page: str, site: str) -> str:
    """SQL: the path of the page `page` below the path of its site version `site` (`/fr/collections/x` on `https://ex.com/fr` gives
    `/collections/x`), without the query; the whole path when the page is outside it. The same rule as `report.rubric_of`."""
    path = f"split_part(split_part(regexp_replace({page}, '^https?://[^/]+', ''), '?', 1), '#', 1)"
    base = f"rtrim(split_part(regexp_replace({site}, '^https?://[^/]+', ''), '?', 1), '/')"
    return f"(CASE WHEN {base} <> '' AND ({path} = {base} OR starts_with({path}, {base} || '/')) THEN substr({path}, length({base}) + 1) ELSE {path} END)"


def _pages(only_reference: bool, redirects: bool) -> str:
    """One row per page and reference (the brand's every reference when `only_reference` is False, so the index on
    `matches.reference_id` is used for one); `section` is the rubrique of the page: the first segment of its path below the path of its
    site version ("/collections" for `/fr/collections/x` on `https://ex.com/fr`), "/" for the version's home page.
    `redirects`: the `pages.redirect_*` columns exist (`has_redirect_columns`). A page counts as read when its read succeeded, or (the rule is on:
    `%(conclude)s`) when it redirected `clear`ly, or when it was sent to the home page or a parent page (`home`: ambiguous) and a PERSON marked it
    replaced for this visual and it was read again after the mark: the person validates what the algorithm only proposes."""
    tracked = ("(p.links_tracked OR (%(conclude)s AND (p.redirect_kind = 'clear' OR (p.redirect_kind = 'home' AND bool_or(pr.page_id IS NOT NULL) "
               "AND COALESCE(bool_or(p.read_started_at > pr.marked_at), false)))))") if redirects else "p.links_tracked"
    target = "p.redirect_url, p.redirect_hops, p.redirect_kind" if redirects else "NULL::text AS redirect_url, NULL::int AS redirect_hops, NULL::text AS redirect_kind"
    return f"""
    SELECT m.reference_id, p.id AS page_id, p.url, p.crawled_at, s.id AS site_id, bool_or(pr.page_id IS NOT NULL) AS marked,
           COALESCE(bool_or(p.read_started_at > pr.marked_at), false) AS checked, COALESCE(p.http_status = {CONSENT_WALL}, false) AS walled,
           '/' || split_part({_rubric_path('p.url', 's.url')}, '/', 2) AS section,
           {target},
           CASE WHEN p.status = 'done' AND {tracked} AND p.crawled_at >= rd.read_at AND COALESCE(bool_or(ip.last_seen >= p.read_started_at), false) THEN 'still'
                WHEN p.status = 'done' AND ({tracked} OR p.http_status IN (404, 410)) AND p.crawled_at >= rd.read_at AND NOT rd.suspect
                     AND NOT {interrupted_sql('s.id', 'rd.read_at')} THEN 'gone'
                ELSE 'unknown' END AS state
    FROM matches m
    JOIN site_images si ON si.id = m.site_image_id
    JOIN sites s ON s.id = si.site_id
    JOIN image_pages ip ON ip.image_id = si.id
    JOIN pages p ON p.id = ip.page_id
    LEFT JOIN reviews v ON v.reference_id = m.reference_id AND v.site_image_id = m.site_image_id
    LEFT JOIN page_replacements pr ON pr.reference_id = m.reference_id AND pr.page_id = p.id
    LEFT JOIN LATERAL (SELECT c.started_at AS read_at, c.suspect FROM crawl_runs c WHERE c.site_id = s.id AND c.status = 'done'
                       ORDER BY c.started_at DESC LIMIT 1) rd ON true
    WHERE {"m.reference_id = %(ref)s" if only_reference else "TRUE"} AND s.brand_id = %(brand)s AND v.decision IS DISTINCT FROM 'ecarte'
      -- The copy a wider address keeps of a page that a more precise address of the brand has too (`/en-us/x` under the whole domain
      -- next to US): the page is US's (`crawl.narrower_addresses`), and the wider address no longer reads it, so its copy says nothing.
      AND NOT EXISTS (SELECT 1 FROM sites o JOIN pages q ON q.site_id = o.id AND q.url = p.url
                      WHERE o.brand_id = s.brand_id AND o.id <> s.id AND length(o.url) > length(s.url))
    GROUP BY m.reference_id, p.id, p.url, s.id, p.status, p.links_tracked, p.http_status, p.crawled_at, p.read_started_at, rd.read_at, rd.suspect
"""


def counts(conn: psycopg.Connection, brand_id: uuid.UUID, reference_id: uuid.UUID, *, conclude: bool = False) -> list[Row]:
    """How many pages are in each state, marked replaced or not, per site version and section:
    (site_id, label, host, section, state, marked, pages)."""
    return conn.execute(
        f"""SELECT g.site_id, COALESCE(NULLIF(st.label, ''), '') AS label, st.url AS site_url, g.section, g.state, g.marked, count(*) AS pages
            FROM ({_pages(True, has_redirect_columns(conn))}) g JOIN sites st ON st.id = g.site_id
            GROUP BY g.site_id, st.label, st.url, g.section, g.state, g.marked""",
        {"ref": reference_id, "brand": brand_id, "conclude": conclude},
    ).fetchall()


def pages(conn: psycopg.Connection, brand_id: uuid.UUID, reference_id: uuid.UUID, *, site: Optional[uuid.UUID] = None,
          section: Optional[str] = None, state: Optional[str] = None, marked: Optional[bool] = None, limit: int = 50,
          offset: int = 0, conclude: bool = False) -> list[Row]:
    """`limit` pages from `offset` (at most `MAX_PAGES_PER_REQUEST`), by address, narrowed to a site version, a section, a
    state and whether they were marked replaced. `walled`: a consent notice hid the page (never "gone"). `redirect_url`, `redirect_hops`,
    `redirect_kind`: where a page that answered with another page ended (null for a page that did not). `checked`: the page was read again after it was marked, so its state is
    the answer to the mark (before that, the state is about the page as it was)."""
    return conn.execute(
        f"""SELECT g.url, g.site_id, g.section, g.state, g.marked, g.checked, g.walled, g.redirect_url, g.redirect_hops, g.redirect_kind
            FROM ({_pages(True, has_redirect_columns(conn))}) g
            WHERE (%(site)s::uuid IS NULL OR g.site_id = %(site)s) AND (%(section)s::text IS NULL OR g.section = %(section)s)
              AND (%(state)s::text IS NULL OR g.state = %(state)s) AND (%(marked)s::boolean IS NULL OR g.marked = %(marked)s)
            ORDER BY g.url LIMIT %(limit)s OFFSET %(offset)s""",
        {"ref": reference_id, "brand": brand_id, "site": site, "section": section, "state": state, "marked": marked,
         "limit": min(limit, MAX_PAGES_PER_REQUEST), "offset": offset, "conclude": conclude},
    ).fetchall()


def page_states(conn: psycopg.Connection, brand_id: uuid.UUID, *, conclude: bool = False) -> dict[tuple, Row]:
    """Every (reference, page address) of the brand with its state and when the page was last read, for the report: one
    query, whatever the number of visuals. (state, crawled_at, redirect_kind, site_id)."""
    rows = conn.execute(f"SELECT g.reference_id, g.url, g.state, g.crawled_at, g.redirect_kind, g.site_id FROM ({_pages(False, has_redirect_columns(conn))}) g",
                        {"brand": brand_id, "conclude": conclude}).fetchall()
    return {(row["reference_id"], row["url"]): row for row in rows}


def suspect_sites(conn: psycopg.Connection, brand_id: uuid.UUID) -> list[Row]:
    """The sites of the brand whose last finished read looks incomplete (`crawl_runs.suspect`): nothing is marked gone from
    them. (site_id, label, site_url, reason)."""
    return conn.execute(
        """SELECT s.id AS site_id, COALESCE(NULLIF(s.label, ''), '') AS label, s.url AS site_url, c.suspect_reason AS reason
           FROM sites s JOIN LATERAL (SELECT c.suspect, c.suspect_reason FROM crawl_runs c WHERE c.site_id = s.id AND c.status = 'done'
                                      ORDER BY c.started_at DESC LIMIT 1) c ON c.suspect
           WHERE s.brand_id = %s ORDER BY s.url""",
        (brand_id,),
    ).fetchall()


def summary(rows: list[Row], suspect: frozenset = frozenset()) -> dict:
    """The counts of `counts`, as totals and per site version (each with its sections, the most pages still online first);
    `marked` is how many of the pages a person marked replaced, whatever their state; `suspect` marks the versions whose last
    read looks incomplete (their ids in `suspect`)."""
    totals = {**dict.fromkeys(STATES, 0), "marked": 0}
    versions: dict[uuid.UUID, dict] = {}
    for row in rows:
        version = versions.setdefault(row["site_id"], {"site_id": str(row["site_id"]), "label": row["label"], "site_url": row["site_url"],
                                                       "suspect": row["site_id"] in suspect, **dict.fromkeys(STATES, 0), "marked": 0, "sections": {}})
        section = version["sections"].setdefault(row["section"], {"section": row["section"], **dict.fromkeys(STATES, 0), "marked": 0})
        for counter in (totals, version, section):
            counter[row["state"]] += row["pages"]
            counter["marked"] += row["pages"] if row["marked"] else 0
    for version in versions.values():
        version["sections"] = sorted(version["sections"].values(), key=lambda item: (-item["still"], item["section"]))
    return {"totals": {**totals, "pages": sum(totals[state] for state in STATES)},
            "versions": sorted(versions.values(), key=lambda item: (-item["still"], item["site_url"]))}


def total(rows: list[Row], *, site: Optional[uuid.UUID] = None, section: Optional[str] = None, state: Optional[str] = None,
          marked: Optional[bool] = None) -> int:
    """How many pages `pages` can list for these narrowings, to page through them."""
    return sum(row["pages"] for row in rows if (site is None or row["site_id"] == site) and (section is None or row["section"] == section)
               and (state is None or row["state"] == state) and (marked is None or row["marked"] == marked))


def by_visual(conn: psycopg.Connection, brand_id: uuid.UUID, *, conclude: bool = False) -> list[Row]:
    """The visuals a person confirmed (a photo decided « à retirer » or « retiré »; unlimited rights are never replaced), with
    the pages in each state, marked replaced or not, and one row with no state for a visual no page is known for:
    (reference, filename, expiry_date, unlimited_rights, thumb_path, storage_path, state, marked, redirect_kind, pages, unlinked)."""
    return conn.execute(
        f"""SELECT r.id AS reference_id, r.filename, r.expiry_date, r.unlimited_rights, r.thumb_path, r.storage_path, g.state, g.marked, g.redirect_kind, count(g.url) AS pages,
                   -- matches (not set aside) that no page is known for: where they are is unknown, so the visual cannot be replaced
                   (SELECT count(*) FROM matches m LEFT JOIN reviews v ON v.reference_id = m.reference_id AND v.site_image_id = m.site_image_id
                    WHERE m.reference_id = r.id AND v.decision IS DISTINCT FROM 'ecarte'
                      AND NOT EXISTS (SELECT 1 FROM image_pages ip WHERE ip.image_id = m.site_image_id)) AS unlinked
            FROM reference_images r LEFT JOIN ({_pages(False, has_redirect_columns(conn))}) g ON g.reference_id = r.id
            WHERE r.brand_id = %(brand)s AND NOT r.unlimited_rights AND EXISTS (
                SELECT 1 FROM matches m JOIN reviews v ON v.reference_id = m.reference_id AND v.site_image_id = m.site_image_id
                WHERE m.reference_id = r.id AND v.decision IN ('retenu', 'traite'))
            GROUP BY r.id, r.filename, r.expiry_date, r.unlimited_rights, r.thumb_path, r.storage_path, g.state, g.marked, g.redirect_kind""",
        {"brand": brand_id, "conclude": conclude},
    ).fetchall()


def visuals(rows: list[Row]) -> list[dict]:
    """One entry per visual from `by_visual`: its pages per state, and whether it is replaced: every page was read again
    and none shows it (a page not read again is never taken for gone, so a visual not measured yet, or with no page known, or with a
    match no page is known for, is not replaced). `redirected`: the pages that answered with another page and that nothing concluded, by kind
    (AXE-835): reading them again cannot settle them, so they are not in `unknown` nor in `pages`, and they never keep a visual from being replaced."""
    found: dict[uuid.UUID, dict] = {}
    for row in rows:
        item = found.setdefault(row["reference_id"], {"row": row, **dict.fromkeys(STATES, 0), "marked": 0, "redirected": {}})
        if not row["state"]:
            continue
        if row["state"] == "unknown" and row["redirect_kind"]:
            item["redirected"][row["redirect_kind"]] = item["redirected"].get(row["redirect_kind"], 0) + row["pages"]
            continue
        item[row["state"]] += row["pages"]
        item["marked"] += row["pages"] if row["marked"] else 0
    return [{"row": item["row"], **{state: item[state] for state in STATES}, "marked": item["marked"], "redirected": item["redirected"], "pages": sum(item[state] for state in STATES),
             "replaced": sum(item[state] for state in STATES) + sum(item["redirected"].values()) > 0 and item["still"] == 0 and item["unknown"] == 0 and not item["row"]["unlinked"]}
            for item in found.values()]


def replaced_references(conn: psycopg.Connection, brand_id: uuid.UUID, *, conclude: bool = False) -> frozenset:
    """The references of the brand that are replaced (see `visuals`): what the home screen leaves out of "expired and online"."""
    return frozenset(item["row"]["reference_id"] for item in visuals(by_visual(conn, brand_id, conclude=conclude)) if item["replaced"])


def pages_showing(conn: psycopg.Connection, brand_id: uuid.UUID, reference_id: uuid.UUID, urls: list[str]) -> dict[str, uuid.UUID]:
    """Among `urls`, the pages that show this visual: address -> page."""
    rows = conn.execute(f"SELECT g.url, g.page_id FROM ({_pages(True, has_redirect_columns(conn))}) g WHERE g.url = ANY(%(urls)s)",
                        {"ref": reference_id, "brand": brand_id, "urls": urls, "conclude": False}).fetchall()  # the state is not read here
    return {row["url"]: row["page_id"] for row in rows}


def set_replaced(conn: psycopg.Connection, org_id: uuid.UUID, reference_id: uuid.UUID, page_ids: list[uuid.UUID], *, replaced: bool,
                 user_id: Optional[uuid.UUID]) -> None:
    """Mark these pages as replaced for the visual, or take the mark off."""
    if not replaced:
        conn.execute("DELETE FROM page_replacements WHERE reference_id = %s AND page_id = ANY(%s)", (reference_id, page_ids))
        return
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO page_replacements (reference_id, page_id, org_id, marked_by) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                        [(reference_id, page_id, org_id, user_id) for page_id in page_ids])
