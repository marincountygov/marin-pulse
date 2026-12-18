#!/usr/bin/env python3
"""Check that an app's slide shows come from the shell's `[data-slides]`, marked up so the shell can run them.

    python3 vendor/marinos/audit-slides.py .           # report
    python3 vendor/marinos/audit-slides.py . --fail    # exit 1 when anything is found

An app marks up a deck, `[data-slides]` with an `id`, whose slides are its `section` children, each with an `id` and an
`h2`. Without JavaScript the slides are a page of cards. The shell does the rest: the full-screen dialog, one slide at
a time, Previous and Next, the keys, a swipe, fullscreen, the address per slide and the page title. This lists, in the
app's own HTML and JavaScript (vendored code, tests, docs and data are skipped):

  - a deck with no `id`, or a `section` in a deck with no `id` or no `h2`,
  - a Fullscreen button (`data-slides-open`) that names no deck on its page, or is not `hidden` in the markup,
  - a slide's own button (`data-slides-start`) outside a deck's slide, or not `hidden` in the markup,
  - a hand-written slide show: the shell's own `slides-show` class in the app's markup or script.

The buttons start hidden so that, without JavaScript, nothing on the page promises a show that cannot open.
"""
from __future__ import annotations

import argparse
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

SKIP = {"vendor", "node_modules", "tests", "archive", "learning", "packages", "docs", ".git", "build", "dist",
        "feeds", "data", "examples"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


def source_files(app: Path):
    for path in sorted(app.rglob("*")):
        if path.is_file() and path.suffix in {".html", ".js"} and not SKIP & set(path.relative_to(app).parts[:-1]):
            yield path


class SlidesPage(HTMLParser):
    """Walk one page: its decks, their slides, and the buttons that open them."""

    def __init__(self, rel: str):
        super().__init__(convert_charrefs=True)
        self.rel = rel
        self.stack: list[dict] = []
        self.decks: set[str] = set()
        self.opens: list[tuple[str, int, bool]] = []
        self.problems: list[str] = []

    def where(self) -> str:
        return f"{self.rel}:{self.getpos()[0]}"

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        parent = self.stack[-1] if self.stack else None
        node = {"tag": tag, "deck": "data-slides" in attributes, "slide": None, "line": self.getpos()[0]}
        if node["deck"]:
            if attributes.get("id"):
                self.decks.add(attributes["id"])
            else:
                self.problems.append(f"{self.where()}: a [data-slides] deck needs an id, so a Fullscreen button can name it")
        if parent and parent["deck"] and tag == "section":
            node["slide"] = {"id": attributes.get("id"), "h2": False, "line": self.getpos()[0]}
        if tag == "h2":
            for each in reversed(self.stack):
                if each["slide"] is not None:
                    each["slide"]["h2"] = True
                    break
        if "data-slides-open" in attributes:
            self.opens.append((attributes.get("data-slides-open") or "", self.getpos()[0], "hidden" in attributes))
        if "data-slides-start" in attributes:
            if not any(each["slide"] is not None for each in self.stack):
                self.problems.append(f"{self.where()}: a data-slides-start button belongs inside a slide (a section of a [data-slides] deck)")
            if "hidden" not in attributes:
                self.problems.append(f"{self.where()}: a data-slides-start button starts hidden; the shell shows it")
        if tag not in VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        while self.stack:
            node = self.stack.pop()
            if node["slide"] is not None:
                slide = node["slide"]
                if not slide["id"]:
                    self.problems.append(f"{self.rel}:{slide['line']}: a slide (a section in a [data-slides] deck) needs an id, for its address")
                if not slide["h2"]:
                    self.problems.append(f"{self.rel}:{slide['line']}: a slide needs an h2, the heading the show moves focus to")
            if node["tag"] == tag:
                break

    def finish(self) -> list[str]:
        self.close()
        for target, line, hidden in self.opens:
            if target not in self.decks:
                self.problems.append(f"{self.rel}:{line}: data-slides-open=\"{target}\" names no [data-slides] deck on this page")
            if not hidden:
                self.problems.append(f"{self.rel}:{line}: a Fullscreen button starts hidden; the shell shows it")
        return self.problems


def audit(app: Path) -> list[str]:
    problems = []
    for path in source_files(app):
        rel = path.relative_to(app).as_posix()
        text = path.read_text(encoding="utf-8", errors="replace")
        for match in re.finditer(r"\bslides-show\b", text):
            problems.append(f"{rel}:{text.count(chr(10), 0, match.start()) + 1}: a hand-written slide show; mark up [data-slides] and the shell draws it")
        if path.suffix == ".html" and ("data-slides" in text):
            parser = SlidesPage(rel)
            parser.feed(text)
            problems.extend(parser.finish())
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("app", type=Path, help="The app's folder")
    parser.add_argument("--fail", action="store_true", help="exit 1 when anything is found")
    args = parser.parse_args()
    problems = audit(args.app.resolve())
    for problem in problems:
        print(problem)
    print(f"Slides: {len(problems)} problem(s).")
    return 1 if problems and args.fail else 0


if __name__ == "__main__":
    sys.exit(main())
