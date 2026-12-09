#!/usr/bin/env python3
"""Browser test of Marin Pulse's search, served over HTTP from this repository: the box on the home page, the results page
(search.html) and the list they read (search-sources.json, data/search-index.json).

The App Shell tests <marin-search> itself. This checks what is Pulse's own: the box covers the home cards, Enter opens the results
page, results are grouped by kind and open this site's pages, a shared link brings the search back, a list that fails to load says
so, and nothing scrolls sideways at 320 px or logs an error.

Needs Playwright for Python and Chromium:  python3 -m pip install playwright && python3 -m playwright install chromium
Run:  python3 tests/browser_search.py
"""
from __future__ import annotations

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def wait_until(page, expression, timeout=10000):
    """Poll with evaluate: the page's Content Security Policy refuses the string evaluation wait_for_function does."""
    waited = 0
    while waited <= timeout:
        if page.evaluate(f"() => Boolean({expression})"):
            return
        page.wait_for_timeout(100)
        waited += 100
    raise AssertionError(f"Timed out waiting for: {expression}")


def searched(page, query):
    """Wait for the count line of this search, and give the count."""
    wait_until(page, f"(document.querySelector('marin-search marin-results')?.lineText?.() || '').endsWith('“{query}”')")
    return int(page.evaluate("document.querySelector('marin-search marin-results').lineText()").split()[0].replace(",", ""))


def hrefs(page):
    return page.eval_on_selector_all("marin-search a[data-search-result]", "els => els.map(e => e.href)")


def run(page, base):
    # The home page: the best results in place of the cards, and no action buttons.
    page.goto(base)
    box = page.get_by_role("searchbox", name="Search")
    box.wait_for()
    require(page.is_visible("#docs-collections") and not hrefs(page), "The cards show before anyone searches")
    require(box.get_attribute("placeholder") is None, "The box has no placeholder")
    require(page.locator("main marin-actions").count() == 0, "A home page with a search has no action buttons")
    box.fill("health")
    count = searched(page, "health")
    require(count > 8 and len(hrefs(page)) == 8 and not page.is_visible("#docs-collections"), f"The best 8 of {count} replace the cards")
    require(page.inner_text(".app-search__more a") == f"All {count} results", "A link to every result")
    box.press("Escape")
    require(box.input_value() == "" and page.is_visible("#docs-collections"), "Escape brings the cards back")

    # Enter opens the results page: one h1, one search, every result reachable, grouped by kind.
    box.fill("health")
    box.press("Enter")
    page.wait_for_url(f"{base}search.html?q=health")
    require(searched(page, "health") == count, "The results page finds the same results")
    require(page.title() == "health | Search | Marin Pulse", f"The tab title has the search: {page.title()}")
    require(page.locator("h1").all_inner_texts() == ["Search"], f"One h1: {page.locator('h1').all_inner_texts()}")
    require(page.get_attribute(".app-title__link", "href") == "./", "The app name links to the home page")
    more = page.locator(".app-search__group button")
    while more.count():
        more.first.click()
    headings = page.locator(".app-search__group h2").all_inner_texts()
    require({h.rsplit(" (", 1)[0] for h in headings} <= {"Organizations", "Programs", "Places", "Services", "People", "Projects", "Events"}, f"Results are grouped by kind: {headings}")
    found = hrefs(page)
    require(len(found) == count == sum(int(h.rsplit("(", 1)[1][:-1]) for h in headings), "Every counted result can be reached")
    for href in found:
        require(href.startswith(base), f"Results open pages of this site: {href}")

    # A shared link brings the search back, and the kind's plural is its heading (People, not Persons).
    page.goto(f"{base}search.html?q=Sackett")
    searched(page, "Sackett")
    require(any(h.startswith("People (") for h in page.locator(".app-search__group h2").all_inner_texts()), "A person is listed under People")
    require(f"{base}people/mary-sackett.html" in hrefs(page), f"A person opens their own page: {hrefs(page)}")

    # No match: the way back.
    page.goto(f"{base}search.html?q=zzzzqqxx")
    require(searched(page, "zzzzqqxx") == 0, "Nothing matches")
    require(page.get_by_role("link", name="Marin Pulse home page").get_attribute("href") == base, "No match links to the home page")

    # A list that does not load says so, and Try again reads it.
    page.route("**/data/search-index.json", lambda r: r.fulfill(status=500, body=""))
    page.goto(f"{base}search.html?q=novato")
    wait_until(page, "document.querySelector('marin-search marin-results .results-line')?.innerText.trim() === 'Search could not load.'")
    page.unroute("**/data/search-index.json")
    page.get_by_role("button", name="Try again").click()
    require(searched(page, "novato") > 0, "Try again brings the results")

    # Narrow screen.
    page.set_viewport_size({"width": 320, "height": 700})
    for address in ("", "search.html?q=health"):
        page.goto(base + address)
        page.get_by_role("searchbox", name="Search").fill("health")
        searched(page, "health")
        require(page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), f"No horizontal scroll at 320 px: {address or 'home'}")
    page.set_viewport_size({"width": 1200, "height": 800})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/"
    problems = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for scheme in ("light", "dark"):
            context = browser.new_context(color_scheme=scheme, viewport={"width": 1200, "height": 800})
            # The shell reads the MarinOS catalog and the app's Updates from outside; answer them locally.
            context.route("https://marincountygov.github.io/marin-os/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"}, body="[]"))
            context.route("https://api.github.com/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"}, body="[]"))
            page = context.new_page()
            page.on("pageerror", lambda e: problems.append(str(e)))
            page.on("console", lambda m: problems.append(m.text) if m.type == "error" and "ERR_" not in m.text and "Failed to load resource" not in m.text and "[Marin App Shell] Search:" not in m.text else None)
            run(page, base)
            context.close()
        browser.close()
    server.shutdown()
    require(not problems, f"Console or page errors: {problems}")
    print("Marin Pulse search (light and dark): PASS")


if __name__ == "__main__":
    main()
