#!/usr/bin/env python3
"""Checks on the pages in this repo that are generated, without a browser. Needs Node.

1. No page was left with the generator's placeholder date ("Updated recently").
2. Every page has a language, a title, exactly one h1, and unique ids.
3. Every relative link and file reference lands on a file that exists, and every same-page #link has a target.
4. Organization pages carry no localhost links, and their tabs and record lists are complete.
5. The Budget, Service area, Program and Place pages are in the same checks as the others.

Run: python3 tests/test_generated.py
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlparse


class _VisibleText(HTMLParser):
    """The text a page shows: everything outside script and style elements."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self._hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._hidden += 1
        else:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._hidden:
            self._hidden -= 1

    def handle_data(self, data):
        if not self._hidden:
            self.parts.append(data)


def visible_text(html: str) -> str:
    parser = _VisibleText()
    parser.feed(html)
    parser.close()
    return "".join(parser.parts)

ROOT = Path(__file__).resolve().parents[1]
SITES = {site["id"]: site["url"] for site in json.loads((ROOT / "vendor/marinos/sites.json").read_text(encoding="utf-8"))}  # the catalog copy the shell ships


def action_groups(text):
    """The <marin-actions> groups of a page, each as its attributes, with data-csvs and data-tabs read as JSON."""
    import html as html_lib
    found = []
    for attrs in re.findall(r"<marin-actions\b([^>]*)>", text):
        group = {name: html_lib.unescape(value) for name, value in re.findall(r'([\w-]+)="([^"]*)"', attrs)}
        group.update({name: True for name in re.findall(r'\s(data-[\w-]+)(?=\s|$)', attrs)})
        for key in ("data-csvs", "data-tabs"):
            if key in group:
                group[key] = json.loads(group[key])
        found.append(group)
    return found


def page_group(text):
    return next(g for g in action_groups(text) if g.get("context") == "page")


def csv_ids(text):
    return [c["id"] for g in action_groups(text) for c in g.get("data-csvs", [])]
PAGES = sorted(p for p in [ROOT / "index.html", ROOT / "search.html", *(ROOT / "organization").glob("*.html"), *(ROOT / "service-areas").glob("*.html"), *(ROOT / "programs").glob("*.html"), *(ROOT / "places").glob("*.html"), *(ROOT / "projects").glob("*.html"), *(ROOT / "people").glob("*.html"), *(ROOT / "events").glob("*.html")])
UPDATED = re.compile(r'<p class="doc-updated">Updated [^<]*</p>')


def attr_values(html: str, name: str):
    return re.findall(rf'\b{name}="([^"]*)"', html)


class PageTests(unittest.TestCase):
    def test_pages_found(self):
        self.assertGreaterEqual(len(PAGES), 20)

    def test_ids_are_used_once_per_page(self):
        # The Wrapped list once gave every team's card the same ids (intro, intro-title), so each card's
        # aria-labelledby named the first team's heading.
        bad = []
        for p in PAGES + sorted((ROOT / "wrapped").glob("*.html")):
            ids = re.findall(r'\sid="([^"]+)"', p.read_text(encoding="utf-8"))
            bad += [f"{p.relative_to(ROOT)}: {i}" for i in sorted({i for i in ids if ids.count(i) > 1})]
        self.assertEqual(bad, [], f"Fix the generator (scripts/build-organization.js), then rebuild: {bad[:5]}")

    def test_every_page_has_the_shared_footer_and_one_feedback_link(self):
        # Generated pages below the home page once drew their own footer with one MarinOS link, so
        # About, Security and the other links were missing (for example places/fairfax.html).
        # The shared footer draws the app links, one MarinOS link and the feedback link; app-url sends
        # the app links to the home page's sections.
        bad = []
        for p in PAGES:
            text = p.read_text(encoding="utf-8")
            home = "" if p == ROOT / "index.html" else ' app-url="./"' if p.parent == ROOT else ' app-url="../"'
            footer = f'<marin-app-footer app-name="Marin Pulse"{home}></marin-app-footer>'
            if text.count("<marin-app-footer") != 1 or footer not in text or "site-footer" in text or "app-feedback" in text:
                bad.append(str(p.relative_to(ROOT)))
        self.assertEqual(bad, [], f"Fix the generator (scripts/build-organization.js), then rebuild: {bad[:5]}")

    def test_every_page_has_the_shared_header_and_no_breadcrumb(self):
        # The generated pages once drew an older header with a breadcrumb. The shared header draws the app name
        # (plain text, a link home through body[data-app-root]); the page's own title is its one h1.
        bad = []
        for p in PAGES:
            if p.parent == ROOT:
                continue
            text = p.read_text(encoding="utf-8")
            if (text.count("<marin-app-header") != 1 or 'data-app-root="../"' not in text or 'title-heading="false"' not in text
                    or "site-header" in text or "breadcrumb" in text or "docs-brand-icon" in text):
                bad.append(str(p.relative_to(ROOT)))
        self.assertEqual(bad, [], f"Fix the generator (scripts/build-organization.js), then rebuild: {bad[:5]}")

    def test_no_placeholder_dates(self):
        left = [str(p.relative_to(ROOT)) for p in PAGES if "Updated recently" in p.read_text(encoding="utf-8")]
        self.assertEqual(left, [], f"Run node scripts/stamp-updated-dates.js: {left}")

    def test_organization_pages_have_no_local_links(self):
        # A page built with --local points at localhost; rebuild without it before committing.
        local = [p.name for d in ("organization", "service-areas", "programs", "places", "projects") for p in (ROOT / d).glob("*.html") if "localhost" in p.read_text(encoding="utf-8")]
        self.assertEqual(local, [], f"Rebuild with: node scripts/build-organization.js (no --local): {local}")

    def test_organization_tabs_are_complete(self):
        # Every tab link has a section, and every record list says where its data is and what to match.
        for page in (ROOT / "organization").glob("*.html"):
            html = page.read_text(encoding="utf-8")
            if page.name == "index.html":
                continue
            self.assertIn('id="app-nav"', html, f"{page.name}: no tab bar")
            sections = set(re.findall(r'data-tab-section="([^"]+)"', html))
            for target in re.findall(r'<nav id="app-nav"[^>]*>(.*?)</nav>', html)[0].split('href="#')[1:]:
                self.assertIn(target.split('"')[0], sections, f"{page.name}: tab link without a section")
            for tag in re.findall(r"<div data-key-numbers [^>]*>", html):
                self.assertIn("data-src=", tag, f"{page.name}: key numbers without data-src")
                self.assertTrue("data-fields=" in tag or "data-compute=" in tag, f"{page.name}: key numbers without data-fields or data-compute")
            for tag in re.findall(r"<div data-chart [^>]*>", html):
                # A chart reads a file (data-src) or amounts the page holds (data-inline, a block that must exist).
                self.assertTrue("data-src=" in tag or "data-inline=" in tag, f"{page.name}: chart without data-src or data-inline")
                inline = re.search(r'data-inline="([^"]+)"', tag)
                if inline:
                    self.assertIn(f'id="{inline.group(1)}"', html, f"{page.name}: chart data block missing")
                # The shared chart code draws it: a title, and no chart library of the page's own.
                self.assertIn("data-chart-title=", tag, f"{page.name}: chart without data-chart-title")
                self.assertNotIn("data-chart-lib=", tag, f"{page.name}: chart names a chart library")
            for tag in re.findall(r"<div data-(?:record-list|key-numbers|chart) [^>]*>", html):
                # a match field and its value go together
                self.assertEqual("data-match=" in tag, "data-value=" in tag, f"{page.name}: data-match and data-value")
            for tag in re.findall(r"<div data-record-list [^>]*>", html):
                for needed in ("data-src", "data-title"):
                    self.assertIn(needed + "=", tag, f"{page.name}: record list without {needed}")

    def test_every_chart_is_drawn_by_the_shell_with_its_own_buttons(self):
        # Charts come from the shared chart code (no Chart.js), and every chart has its own Copy, Download and Fullscreen.
        self.assertFalse((ROOT / "vendor/chart.min.js").exists())
        pages = [p for d in ("organization", "service-areas", "programs", "places", "projects", "people", "events") for p in (ROOT / d).glob("*.html")]
        charted = 0
        for page in pages:
            html = page.read_text(encoding="utf-8")
            self.assertNotIn("chart.min.js", html, page.name)
            blocks = re.findall(r'<div class="chart-block">(<marin-actions [^>]*>)</marin-actions>(?:<script [^>]*>[^<]*</script>)?<div data-chart ', html)
            self.assertEqual(len(blocks), html.count("<div data-chart "), f"{page.name}: a chart without its own buttons")
            for group in blocks:
                self.assertIn('context="chart"', group, page.name)
                self.assertIn('expand=".chart-block"', group, page.name)
                self.assertNotIn(" actions=", group, page.name)
            charted += bool(blocks)
        self.assertGreater(charted, 200)

    def test_budget_tab_shows_the_latest_year_and_links_to_marin_budget(self):
        # A department's Budget tab: the latest year's cards, its revenues and expenditures, then a link to Marin Budget.
        cda = (ROOT / "organization/cda.html").read_text(encoding="utf-8")
        tab = cda[cda.index('data-tab-section="budget"'):]
        tab = tab[:tab.index("</section>")]
        self.assertIn('class="mm-stats-kpis"', tab)
        self.assertIn('<h3 id="budget-by-type">Revenues and expenditures</h3>', tab)
        self.assertIn("budget-table", tab)
        self.assertRegex(tab, r'<p><a class="app-out-link" href="https://marincountygov\.github\.io/marin-budget/budget/accounting/departments/\d+\.html"><svg[^>]*>.*?</svg><span>Community Development Agency on Marin Budget</span></a></p>$')
        self.assertIn('<a href="#budget">Budget</a>', cda)
        # One year only: no earlier years, no planned years, no description of changes.
        years = set(re.findall(r"FY \d{4}-\d{2}", tab))
        self.assertEqual(len(years), 1, years)
        self.assertNotIn("2027-28", cda)
        self.assertNotIn("budget-changes", cda)

    def test_organization_pages_have_dashboard_about_and_actions(self):
        text = (ROOT / "organization/cda.html").read_text(encoding="utf-8")
        nav = re.search(r'<nav id="app-nav"[^>]*>(.*?)</nav>', text, re.S).group(1)
        labels = re.findall(r">([^<]+)</a>", nav)
        # Dashboard first, then About; Marin Links has no tab.
        self.assertEqual(labels[:2], ["Dashboard", "About"])
        self.assertNotIn("Links", labels)
        # Marin Reach is hidden on MarinOS: it has no tab, Dashboard card or link on a page (organization/links.json has no "reach" app).
        self.assertNotIn("marin-reach", text)
        self.assertNotIn("Reach sections", text)
        # The Mentions tab is its numbers, then the latest mentions, then a link that opens Marin Mentions on the past 60 days,
        # filtered to the organization, drawn like the feedback link with the Mentions icon. It has no sub-tabs.
        tab = text[text.index('data-tab-section="mentions"'):]
        tab = tab[:tab.index("</section>")]
        self.assertLess(tab.index("data-key-numbers"), tab.index('<h3 id="mentions-latest">Latest mentions</h3>'))
        self.assertRegex(tab, r'<p><a class="app-out-link" href="https://[^"]*marin-mentions/\?time=60d&amp;monitors=[^"]+"><svg[^>]*>.*?</svg><span>Community Development Agency on Marin Mentions</span></a></p>$')
        self.assertNotIn("subtab", text)
        self.assertNotIn("Marin Links", text)
        self.assertNotIn("Campaigns", labels)
        self.assertNotIn("Overview", labels)
        # The default view is the Dashboard, and it links to the other tabs for more.
        self.assertLess(text.index('data-tab-section="dashboard"'), text.index('data-tab-section="about"'))
        dash = text[text.index('data-tab-section="dashboard"'):text.index('data-tab-section="about"')]
        self.assertIn('<p class="org-dash__more"><a href="#budget">Budget</a></p>', dash)
        self.assertNotIn("More in", dash)
        # Every Dashboard link opens its tab and reads the tab's name; the tab links out to the app.
        self.assertIn('<p class="org-dash__more"><a href="#mentions">Mentions</a></p>', dash)
        self.assertNotRegex(dash, r'class="org-dash__more"><a href="(?!#)')
        self.assertNotRegex(dash, r'class="org-dash__more"><a [^>]*>All ')
        # Divisions and Programs are tabs only; Mentions follows the Budget.
        self.assertIn('id="dash-divisions"', dash)
        self.assertIn('id="dash-programs"', dash)
        self.assertNotIn('id="dash-links"', dash)
        self.assertIn("data-timeframe=", dash)
        self.assertNotIn('id="dash-about"', dash)
        # The buttons sit below the tabs and follow the open tab: each CSV names the tab it is for.
        self.assertLess(text.index('<nav id="app-nav"'), text.index('<marin-actions context="page"'))
        group = page_group(text)
        tabs = {c["id"]: c.get("tab") for c in group["data-csvs"]}
        self.assertEqual((tabs.get("programs"), tabs.get("budget")), ("programs", "budget"))
        self.assertNotIn("dashboard", group["data-tabs"]["content"] + group["data-tabs"]["json"])
        for tab in ("programs", "budget", "about", "data"):
            self.assertIn(f'id="page-data-{tab}"', text)
        # JSON is offered where the page carries its data.
        self.assertIn("data-json", group)
        self.assertNotIn("data-json", page_group((ROOT / "organization/index.html").read_text(encoding="utf-8")))
        # The page group reads the content on organization, service area and budget pages.
        for rel in ("organization/cda.html", "organization/index.html", "service-areas/index.html", "service-areas/public-safety.html"):
            page = page_group((ROOT / rel).read_text(encoding="utf-8"))
            self.assertTrue(page.get("for"), rel)

    def test_engage_tabs_list_campaigns_with_their_questions(self):
        data = json.loads((ROOT / "engage/data/campaigns.json").read_text(encoding="utf-8"))["campaigns"]
        for c in data:
            page = ROOT / (f"projects/{c['project']}.html" if "project" in c else f"organization/{c['organization']}.html")
            text = page.read_text(encoding="utf-8")
            nav = re.search(r'<nav id="app-nav"[^>]*>(.*?)</nav>', text, re.S).group(1)
            self.assertIn("Engage", re.findall(r">([^<]+)</a>", nav), c["id"])
            self.assertIn('id="dash-engage"', text, c["id"])
            tab = text[text.index('id="engage"'):]
            self.assertIn(f'<a href="{c["url"]}">', tab)
            for q in c["questions"]:
                self.assertIn(q["url"], tab, c["id"])
        # Pages with no campaign have no Engage tab.
        self.assertNotIn('id="engage"', (ROOT / "organization/board.html").read_text(encoding="utf-8"))
        self.assertNotIn('id="engage"', (ROOT / "projects/west-marin-visioning.html").read_text(encoding="utf-8"))

    def test_phone_numbers_are_tel_links(self):
        for page in (ROOT / "organization").glob("*.html"):
            text = page.read_text(encoding="utf-8")
            for number in re.findall(r"<dt>Telephone</dt><dd>(.*?)</dd>", text):
                if re.search(r"\d{3}\D*\d{3}\D*\d{4}", number):
                    self.assertRegex(number, r'^<a href="tel:\+1\d{10}">', page.name)
                else:
                    self.assertNotIn("tel:", number, page.name)

    def test_budget_charts_match_their_tables(self):
        money = lambda t: int(t.replace("$", "").replace(",", "").replace("\u2212", "-").replace("+", ""))
        text = (ROOT / "organization/cda.html").read_text(encoding="utf-8")
        specs = {i: json.loads(raw) for i, raw in re.findall(r'<script type="application/json" id="([^"]+-data)">(.*?)</script>', text, re.S)}
        for inline in re.findall(r'data-inline="([^"]+)"', text):
            self.assertIn(inline, specs)
        table = re.search(r"<caption>Revenues and expenditures, [^<]+</caption>.*?</table>", text, re.S).group(0)
        rows = dict((label, money(v)) for label, v in re.findall(r'<th scope="row">([^<]+)</th><td class="budget-table__num">([^<]+)</td>', table))
        types = specs["budget-chart-types-data"]
        self.assertEqual(len(types["series"]), 1)
        for label, value in zip(types["labels"], types["series"][0]["values"]):
            self.assertEqual(rows[label], value, label)
        # Every chart uses whole dollars; the shared chart code writes its sentence from the numbers, so none is passed.
        for key, spec in specs.items():
            self.assertEqual(spec["format"], "currency", key)
            self.assertNotIn("summary", spec, key)


    def test_csv_downloads_where_the_page_holds_a_table(self):
        # Each CSV item has its rows in the page, a header row first and the same number of cells in every row.
        for rel, count in (("organization/cda.html", 2), ("organization/hhs.html", 2), ("service-areas/public-safety.html", 2), ("organization/index.html", 1), ("service-areas/index.html", 1),
                           ("programs/cda-building-and-safety.html", 1)):
            text = (ROOT / rel).read_text(encoding="utf-8")
            # Every table has its own Copy and Download buttons and a CSV read from the table; the page's own CSV items are counted apart.
            blocks = re.findall(r'<div class="table-block" id="([^"]+)">', text)
            tables = {g["for"]: g for g in action_groups(text) if g.get("context") == "table"}
            for block in blocks:
                self.assertIn(f"#{block} .table-scroll", tables, f"{rel}: {block} has no buttons")
                self.assertEqual([c["id"] for c in tables[f"#{block} .table-scroll"]["data-csvs"]], [block], f"{rel}: {block} has no CSV")
            ids = [i for i in csv_ids(text) if i not in blocks]
            self.assertEqual(len(ids), count, rel)
            for csv_id in ids + blocks:
                rows = json.loads(re.search(rf'<script type="application/json" id="csv-{csv_id}">(.*?)</script>', text, re.S).group(1))
                self.assertGreater(len(rows), 1, f"{rel}: {csv_id}")
                self.assertEqual({len(r) for r in rows}, {len(rows[0])}, f"{rel}: {csv_id} rows differ in width")
        # A program the book has no figures for has no table, so no CSV.
        self.assertEqual(csv_ids((ROOT / "programs/cda-planning-administration.html").read_text(encoding="utf-8")), [])
        # A page with no table offers no CSV.
        self.assertEqual(csv_ids((ROOT / "organization/cda-planning.html").read_text(encoding="utf-8")), [])

    def test_service_areas_and_programs_have_budgets(self):
        area = (ROOT / "service-areas/community-development-and-public-works.html").read_text(encoding="utf-8")
        nav = re.search(r'<nav id="app-nav"[^>]*>(.*?)</nav>', area, re.S).group(1)
        self.assertEqual(re.findall(r">([^<]+)</a>", nav), ["Dashboard", "About", "Programs", "Budget", "Data"])
        self.assertLess(area.index('data-tab-section="dashboard"'), area.index('data-tab-section="about"'))
        self.assertIn('<a href="#budget">Budget</a></p>', area[area.index('data-tab-section="dashboard"'):area.index('data-tab-section="about"')])
        self.assertIn('data-tab-section="budget"', area)
        # A program card is its title and description only; the figures are on the program's page.
        cards = re.search(r'id="programs".*?id="budget"', area, re.S).group(0)
        self.assertNotIn("Administered by", cards)
        self.assertNotIn("expenditures</p>", cards)
        # Like a department, a service area and a program have a chart on the Dashboard and two in the Budget tab.
        for page in (area, (ROOT / "programs/cda-building-and-safety.html").read_text(encoding="utf-8"), (ROOT / "organization/cda.html").read_text(encoding="utf-8")):
            dash = page[page.index('data-tab-section="dashboard"'):page.index('data-tab-section="about"')]
            dash = dash[dash.index('id="dash-budget"'):]
            self.assertEqual(dash[:dash.index("</section>")].count("<div data-chart "), 1)
            tab = page[page.index('data-tab-section="budget"'):]
            self.assertEqual(tab[:tab.index("</section>")].count("<div data-chart "), 2)
        # A service area's Budget tab is the latest budget only, then a link to the service area in Marin Budget.
        tab = area[area.index('data-tab-section="budget"'):]
        tab = tab[:tab.index("</section>")]
        self.assertEqual(len(set(re.findall(r"FY \d{4}-\d{2}", tab))), 1, set(re.findall(r"FY \d{4}-\d{2}", tab)))
        self.assertRegex(tab, r'<a class="app-out-link" href="https://marincountygov\.github\.io/marin-budget/budget/service-areas\.html#community-development-and-public-works">.*<span>Community Development and Public Works on Marin Budget</span></a></p>$')
        # A program's own page has a Budget tab with its fund groups and chart for the latest budget, then a link to its department in Marin Budget.
        program = (ROOT / "programs/cda-building-and-safety.html").read_text(encoding="utf-8")
        self.assertIn('<a href="#budget">Budget</a>', program)
        self.assertIn("program-chart-groups-data", program)
        tab = program[program.index('data-tab-section="budget"'):]
        tab = tab[:tab.index("</section>")]
        self.assertEqual(len(set(re.findall(r"FY \d{4}-\d{2}", tab))), 1)
        self.assertRegex(tab, r'<a class="app-out-link" href="https://marincountygov\.github\.io/marin-budget/budget/accounting/departments/\d+\.html">.*<span>Community Development Agency on Marin Budget</span></a></p>$')
        # Programs open on a Dashboard, then About, like organizations.
        nav = re.search(r'<nav id="app-nav"[^>]*>(.*?)</nav>', program, re.S).group(1)
        self.assertEqual(re.findall(r">([^<]+)</a>", nav), ["Dashboard", "About", "Budget", "Data"])
        self.assertLess(program.index('data-tab-section="dashboard"'), program.index('data-tab-section="about"'))
        # Data files are listed under a Source heading, one item each.
        for rel in ("service-areas/public-safety.html", "programs/cda-building-and-safety.html"):
            self.assertRegex((ROOT / rel).read_text(encoding="utf-8"), r'<h2 id="source">Source</h2><ul><li>', rel)
        # A program the book has no row for has no Budget tab.
        self.assertNotIn('data-tab-section="budget"', (ROOT / "programs/cda-planning-administration.html").read_text(encoding="utf-8"))

    def test_budget_tabs_read_marin_data_and_link_to_marin_budget(self):
        # The Budget pages are in Marin Budget: the figures on a Budget tab come from marin-data, and its links are absolute.
        site = SITES["marin-budget"]
        sheriff = (ROOT / "organization/sheriff.html").read_text(encoding="utf-8")
        self.assertRegex(sheriff, rf'<a class="app-out-link" href="{re.escape(site)}budget/accounting/departments/\d+\.html">')
        self.assertNotIn('id="budget-fy2025-26"', sheriff)
        program = (ROOT / "programs/elections-elections.html").read_text(encoding="utf-8")
        self.assertIn(f'<a href="{site}budget/funds/1000-general-fund.html">General Fund</a>', program)
        for page in PAGES:
            text = page.read_text(encoding="utf-8")
            self.assertNotRegex(text, r'href="(\.\./)+(budget|capital)/', page.name)
        self.assertNotIn("budget/", (ROOT / "index.html").read_text(encoding="utf-8"))
        self.assertNotIn("capital/", (ROOT / "index.html").read_text(encoding="utf-8"))

    def test_service_areas_and_organizations_run_a_to_z(self):
        natural = lambda t: [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", t.casefold())]
        # Service areas, departments, divisions and other bodies are listed by name, A to Z.
        cards = lambda rel: re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', (ROOT / rel).read_text(encoding="utf-8"))
        areas = cards("service-areas/index.html")
        self.assertEqual(len(areas), 5)
        self.assertEqual(areas, sorted(areas, key=natural))
        text = (ROOT / "organization/index.html").read_text(encoding="utf-8")
        for group in re.findall(r'<ul class="search-results-list[^>]*>(.*?)</ul>', text, re.S):
            names = re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', group)
            self.assertEqual(names, sorted(names, key=natural))
        for rel in ("organization/hhs.html",):
            page = (ROOT / rel).read_text(encoding="utf-8")
            grids = re.findall(r'<h2 id="(?:dash-)?[a-z-]*(?:departments|divisions|service-areas)[a-z-]*">[^<]*</h2><ul class="search-results-list[^>]*>(.*?)</ul>', page, re.S)
            self.assertTrue(grids, rel)
            for grid in grids:
                names = re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', grid)
                self.assertGreater(len(names), 1, rel)
                self.assertEqual(names, sorted(names, key=natural), rel)

    def test_programs_are_listed_a_to_z(self):
        # Programs on a service area page and an organization's Programs tab run A to Z by name.
        for rel in ("service-areas/public-safety.html", "organization/cda.html", "organization/hhs.html"):
            text = (ROOT / rel).read_text(encoding="utf-8")
            section = re.search(r'id="programs".*?</ul>', text, re.S).group(0)
            names = re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', section)
            self.assertGreater(len(names), 3, rel)
            self.assertEqual(names, sorted(names, key=str.casefold), rel)

    def test_every_organization_service_area_program_and_budget_page_has_the_buttons(self):
        for d in ("organization", "service-areas", "programs"):
            for page in (ROOT / d).glob("*.html"):
                text = page.read_text(encoding="utf-8")
                self.assertEqual(sum(g.get("context") == "page" for g in action_groups(text)), 1, page.name)
                self.assertNotIn('class="doc-actions"', text, page.name)

    def test_a_division_without_figures_shows_no_budget(self):
        # The book budgets departments (and Health and Human Services' divisions); other divisions show no Budget at all.
        text = (ROOT / "organization/cda-environmental-health-services.html").read_text(encoding="utf-8")
        self.assertNotIn('data-tab-section="budget"', text)
        self.assertNotIn('id="dash-budget"', text)
        self.assertNotIn("budget book gives figures", text)

    def test_headings_have_no_count_lines_under_them(self):
        # A count of the cards below a heading says nothing a person cannot see.
        cda = (ROOT / "organization/cda.html").read_text(encoding="utf-8")
        divisions = re.search(r'id="divisions".*?</section>', cda, re.S).group(0)
        self.assertNotRegex(divisions, r"\d+ divisions\.")
        self.assertNotRegex(cda, r"\d+ programs\.<")

    def test_text_is_clean(self):
        # Text copied from the budget book is cleaned before it is shown (scripts/clean-text.js).
        pages = [p for d in ("organization", "service-areas", "programs") for p in (ROOT / d).glob("*.html")]
        for page in pages:
            # The JSON a page offers is the record as the data has it; the cleaning is for what the page shows.
            text = visible_text(page.read_text(encoding="utf-8"))
            self.assertNotIn("DEPARTMENT BUDGET", text, f"{page.name}: budget book heading")
            self.assertNotIn("Tel:", text, f"{page.name}: contact block")
            self.assertIsNone(re.search(r"[a-z]- (?!and\b|or\b)[A-Za-z]", text), f"{page.name}: word split at a line break")
            self.assertIsNone(re.search(r"[.!?] \.(?:\s|$)", text), f"{page.name}: stray full stop")

    def test_page_basics(self):
        for page in PAGES:
            html = page.read_text(encoding="utf-8")
            name = str(page.relative_to(ROOT))
            self.assertRegex(html, r'<html[^>]*\blang="en', f"{name}: lang")
            self.assertRegex(html, r"<title>[^<]+</title>", f"{name}: title")
            if page != ROOT / "index.html":  # the app's home page has no page heading of its own
                self.assertEqual(len(re.findall(r"<h1[\s>]", html)), 1, f"{name}: exactly one h1")
            ids = attr_values(html, "id")
            self.assertEqual(sorted({i for i in ids if ids.count(i) > 1}), [], f"{name}: duplicate ids")

    def test_links_and_files_exist(self):
        for page in PAGES:
            html = page.read_text(encoding="utf-8")
            name = str(page.relative_to(ROOT))
            ids = set(attr_values(html, "id"))
            for ref in attr_values(html, "href") + attr_values(html, "src"):
                if not ref or ref.startswith(("data:", "mailto:", "tel:", "javascript:")) or re.match(r"^[a-z]+://", ref):
                    continue
                parsed = urlparse(ref)
                if not parsed.path:
                    if parsed.fragment:
                        self.assertIn(parsed.fragment, ids, f"{name}: #{parsed.fragment} has no target")
                    continue
                target = (page.parent / unquote(parsed.path)).resolve()
                if str(target).startswith(str(ROOT)) and not parsed.path.startswith("/"):
                    ok = target.is_file() or (target.is_dir() and (target / "index.html").is_file())
                    self.assertTrue(ok, f"{name}: {ref} does not exist")

    def test_a_place_with_census_statistics_shows_them_in_its_census_tab(self):
        data = ROOT / "organization" / "data"
        records = json.loads((data / "jurisdictions.jsonld").read_text(encoding="utf-8"))["@graph"]
        code = lambda r: next(i["value"] for i in r["identifier"] if i["propertyID"] == "gs:local")
        with_geoid = {code(r) for r in records if any(i["propertyID"] == "census-geoid" for i in r.get("identifier", []))}
        self.assertGreater(len(with_geoid), 20, "the county, the cities and towns and the Census-designated places")
        for stem in ("novato", "marin-county", "bolinas"):
            self.assertIn(stem, with_geoid)
        for page in (ROOT / "places").glob("*.html"):
            if page.name == "index.html":
                continue
            html = page.read_text(encoding="utf-8")
            about = re.search(r'<div id="about" data-tab-section="about" hidden>(.*?)</div>', html, re.S)
            self.assertIsNotNone(about, f"{page.name} has an About tab")
            self.assertNotIn("census", about.group(1), f"{page.name}: the Census tables are not in the About tab")
            has = 'id="census-heading"' in html
            if page.stem not in with_geoid:
                self.assertFalse(has, f"{page.name} has no Census area, so no Census tab")
                self.assertNotIn('href="#census"', html)
                continue
            self.assertTrue(has, f"{page.name} shows its Census statistics in a Census tab")
            self.assertIn('<a href="#about">About</a><a href="#census">Census</a>', html, f"{page.name}: Census comes right after About")
            census = re.search(r'<section class="section" id="census" data-tab-section="census" aria-labelledby="census-heading" hidden>(.*?)</p></section>', html, re.S).group(1)
            # The Dashboard shows three numbers and links to the tab.
            dash = re.search(r'<section class="org-dash" aria-labelledby="dash-census">(.*?)</section>', html, re.S).group(1)
            self.assertEqual(re.findall(r'<p class="app-help-text">([^<]+)</p>', dash), ["Total population", "Median age", "Average household size"])
            self.assertIn('href="#census"', dash)
            self.assertIn("census", csv_ids(html), f"{page.name}: the Census tab downloads as a CSV")
            # the same as a place's page in Marin Census: a table for each topic, four columns, every measure
            self.assertEqual(census.count("<table>"), 10, f"{page.name} has a table for each topic")
            self.assertEqual(census.count('class="place-topic"'), 10)
            self.assertRegex(census, r'<th scope="row">Total population</th><td class="census-cell census-cell--estimate"><span class="census-value">[\d,]+</span></td><td>(\u00b1 [\d,]+)?</td>')
            self.assertIn('<th scope="col">Margin of error (90%)</th>', census)
            self.assertIn('<th scope="col">Out of</th>', census)
            self.assertGreaterEqual(census.count("<tr><th scope=\"row\">"), 41, f"{page.name} shows every measure")
            self.assertIn("American Community Survey 5-year estimates, 2020\u20132024", census)
            source = re.search(r"<p>Source: (.*?)</p>", census).group(1)
            self.assertNotRegex(source, r"(?i)margin of error|confidence")
            self.assertIn(f'href="{SITES["marin-census"]}?place={page.stem}"', census)
            self.assertNotIn("<dl", census, "the statistics are tables, not a list of facts")
        self.assertNotIn("census-heading", (ROOT / "places/marin-district-3.html").read_text(encoding="utf-8"))
        self.assertNotIn("census-heading", (ROOT / "places/civic-center.html").read_text(encoding="utf-8"))

    def test_places_have_a_page_each_and_the_index_lists_them_a_to_z(self):
        natural = lambda t: [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", t.casefold())]
        data = ROOT / "organization" / "data"
        records = [r for f in ("jurisdictions.jsonld", "facilities.jsonld") for r in json.loads((data / f).read_text(encoding="utf-8"))["@graph"]]
        pages = [p for p in (ROOT / "places").glob("*.html") if p.name != "index.html"]
        self.assertEqual(len(pages), len(records), "one page for each jurisdiction and facility")
        codes = {i["value"] for r in records for i in r.get("identifier", []) if i["propertyID"] == "gs:local"}
        self.assertEqual({p.stem for p in pages}, codes, "each page is named for its record's gs:local code")
        index = (ROOT / "places/index.html").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r'<li class="app-card" data-card="', index)), len(records) - 1, "the county is the lede, not a card")
        for group in re.findall(r'<ul class="search-results-list[^>]*>(.*?)</ul>', index, re.S):
            names = re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', group)
            self.assertEqual(names, sorted(names, key=natural))
        district = (ROOT / "places/marin-district-3.html").read_text(encoding="utf-8")
        self.assertIn("Supervisor", district)
        self.assertIn("monitors=marin-district-3", district)
        self.assertNotIn("marin-reach", district)  # Marin Reach is hidden on MarinOS
        place = lambda name: (ROOT / "places" / name).read_text(encoding="utf-8")
        d4 = place("marin-district-4.html")
        for heading in ("Areas", "Regions"):
            self.assertIn(f"<h3>{heading}</h3>", d4)
        self.assertIn(">West Marin</a>", d4)
        oak = place("oak-manor.html")
        self.assertIn("<dt>Type</dt><dd>Area</dd>", oak)
        self.assertRegex(oak, r"<dt>District</dt><dd><a href=\"marin-district-2.html\">District 2</a></dd>")
        venue = (ROOT / "places/civic-center.html").read_text(encoding="utf-8")
        self.assertNotIn("marin-reach", venue)

    def test_no_page_shows_marin_reach(self):
        # Marin Reach shows nowhere for now: no tab, Dashboard card or link, and no Reach code in the generator.
        for page in PAGES:
            self.assertNotIn("marin-reach", page.read_text(encoding="utf-8"), page.name)
        self.assertNotRegex((ROOT / "scripts/build-organization.js").read_text(encoding="utf-8"), r"(?i)\breach\b")

    def test_page_descriptions_have_no_links(self):
        # A lede is the home card's words as plain text.
        for page in PAGES:
            for lede in re.findall(r'<p class="lede">(.*?)</p>', page.read_text(encoding="utf-8"), re.S):
                self.assertNotIn("<a ", lede, page.name)
        self.assertIn('<p class="lede">County departments, offices and other bodies</p>', (ROOT / "organization/index.html").read_text(encoding="utf-8"))

    def test_every_search_result_opens_a_page_that_exists(self):
        entries = json.loads((ROOT / "data/search-index.json").read_text(encoding="utf-8"))["entries"]
        missing = [e["h"] for e in entries if not e["h"].startswith("https://") and not (ROOT / e["h"].split("#")[0]).is_file()]
        self.assertEqual(missing, [], "Fix the addresses in marin-data's build_search_index.py")

    def test_home_cards_come_from_home_json_in_order(self):
        cards = json.loads((ROOT / "home.json").read_text(encoding="utf-8"))["cards"]
        self.assertEqual([c["id"] for c in cards], ["organization", "places", "service-areas", "projects", "people", "events", "wrapped"])
        home = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'app-card__title"><a href="([^"]+)">', home), [c["href"] for c in cards])

    def test_people_have_a_page_each_with_their_mentions(self):
        data = ROOT / "organization" / "data"
        posts = {r["member"]["@id"] for r in json.loads((data / "roles.jsonld").read_text(encoding="utf-8"))["@graph"]}
        # For now only the people who hold a post (the supervisors) are listed.
        people = [r for r in json.loads((data / "people.jsonld").read_text(encoding="utf-8"))["@graph"] if r["@id"] in posts]
        self.assertEqual(len(people), 5)
        code = lambda r: next(i["value"] for i in r["identifier"] if i["propertyID"] == "gs:local")
        monitor = lambda r: next(i["value"] for i in r["identifier"] if i["propertyID"] == "local:marin-mentions-monitor-id")
        pages = sorted(p.stem for p in (ROOT / "people").glob("*.html") if p.name != "index.html")
        self.assertEqual(pages, sorted(code(r) for r in people), "a page for every person")
        index = (ROOT / "people/index.html").read_text(encoding="utf-8")
        names = re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[2-4]>', index)
        self.assertEqual(names, sorted((r["name"] for r in people), key=str.casefold), "A to Z")
        for r in people:
            page = (ROOT / "people" / f"{code(r)}.html").read_text(encoding="utf-8")
            self.assertIn('id="mentions"', page, r["name"])
            self.assertIn(f"monitors/{monitor(r)}.json", page, r["name"])
        sackett = (ROOT / "people/mary-sackett.html").read_text(encoding="utf-8")
        self.assertIn('<a href="../places/marin-district-1.html">District 1</a>', sackett)
        self.assertIn('<a href="../organization/board.html">', sackett)
        self.assertIn('<p class="app-card__detail">Supervisor, District 1</p>', index)
        # Where Pulse already names a person, the name links to their page.
        self.assertIn('href="../people/mary-sackett.html"', (ROOT / "organization/board.html").read_text(encoding="utf-8"))
        self.assertIn('href="../people/mary-sackett.html"', (ROOT / "places/marin-district-1.html").read_text(encoding="utf-8"))

    def test_events_have_a_page_each_with_their_mentions(self):
        events = json.loads((ROOT / "organization/data/events.jsonld").read_text(encoding="utf-8"))["@graph"]
        code = lambda r: next(i["value"] for i in r["identifier"] if i["propertyID"] == "gs:local")
        pages = sorted(p.stem for p in (ROOT / "events").glob("*.html") if p.name != "index.html")
        self.assertEqual(pages, sorted(code(r) for r in events))
        for r in events:
            page = (ROOT / "events" / f"{code(r)}.html").read_text(encoding="utf-8")
            self.assertIn('id="mentions"', page, r["name"])

    def test_every_service_shows_on_its_providers_page(self):
        services = json.loads((ROOT / "organization/data/services.jsonld").read_text(encoding="utf-8"))["@graph"]
        self.assertTrue(services)
        for x in services:
            page = (ROOT / "organization" / (x["provider"]["@id"].split("/")[-1] + ".html")).read_text(encoding="utf-8")
            self.assertIn('<a href="#services">Services</a>', page)
            self.assertIn(f"<li>{x['name']}", page, x["name"])

    def test_projects_link_to_the_office_that_runs_them_and_back(self):
        data = [x for x in json.loads((ROOT / "projects/data/projects.json").read_text(encoding="utf-8"))["projects"] if x.get("pulse")]
        for x in data:
            self.assertIn("owner", x, f"{x['id']} names the organization that runs it")
            org = x["owner"].split("/")[-1]
            page = (ROOT / "projects" / f"{x['id']}.html").read_text(encoding="utf-8")
            self.assertIn(f'<dt>Run by</dt><dd><a href="../organization/{org}.html">', page)
            owner = (ROOT / "organization" / f"{org}.html").read_text(encoding="utf-8")
            self.assertIn('<a href="#projects">Projects</a>', owner)
            self.assertIn(f'href="../projects/{x["id"]}.html"', owner)

    def test_projects_have_a_page_each_with_the_apps_they_name(self):
        data = json.loads((ROOT / "projects/data/projects.json").read_text(encoding="utf-8"))["projects"]
        data = [x for x in data if x.get("pulse")]
        pages = sorted(p.stem for p in (ROOT / "projects").glob("*.html") if p.name != "index.html")
        self.assertEqual(pages, sorted(x["id"] for x in data))
        index = (ROOT / "projects/index.html").read_text(encoding="utf-8")
        names = [n for n in re.findall(r'app-card__title"><a href="[^"]+">([^<]+)</a></h[23]>', index)]
        self.assertEqual(names, sorted(x["name"] for x in data))
        for x in data:
            page = (ROOT / "projects" / f"{x['id']}.html").read_text(encoding="utf-8")
            self.assertEqual('id="mentions"' in page, bool(x.get("mentions")), x["id"])
            self.assertNotIn('id="reach"', page, x["id"])  # Marin Reach is hidden on MarinOS
            if x.get("mentions"):
                self.assertIn(f"monitors/project-{x['id']}.json", page)

    def test_places_and_districts_point_at_each_other(self):
        place = lambda name: (ROOT / "places" / name).read_text(encoding="utf-8")
        greenbrae = place("greenbrae.html")
        self.assertRegex(greenbrae, r"<dt>District</dt><dd><a href=\"marin-district-2.html\">District 2</a></dd>")
        self.assertIn('id="dash-districts"', greenbrae)
        novato = place("novato.html")
        self.assertIn("<dt>Districts</dt>", novato)
        about = re.search(r'<dl class="details">.*?</dl>', novato, re.S).group(0)
        self.assertEqual(about.count("(partly)"), 2, "a city in two districts is partly in each")
        district = place("marin-district-2.html")
        self.assertIn("<h3>Cities and towns</h3>", district)
        self.assertIn("<h3>Communities</h3>", district)
        for name in ("Greenbrae", "Fairfax", "San Rafael"):
            self.assertIn(f">{name}</a>", district)
        self.assertNotIn(">Bolinas</a></h3>", district.split('id="places"')[1].split('id="people"')[0])


if __name__ == "__main__":
    unittest.main()
