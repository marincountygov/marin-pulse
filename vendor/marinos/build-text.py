#!/usr/bin/env python3
"""Fill an app's pages with words from its word lists, and draw its tab lists.

    python3 vendor/marinos/build-text.py .            # write the words and tabs into the app's pages
    python3 vendor/marinos/build-text.py . --check    # change nothing; exit 1 when a list has a problem or a page is out of date

Every word a person sees comes from a word list (marin-digital-standards product-design/schema-first.md): the shell's
(text.json beside this script) and the app's (text.json next to its page). Both follow Marin UI's text.schema.json, also
beside this script. In the app's HTML pages this:
  - writes the words for `data-text="key"` into the element, and for `data-text-aria-label`, `data-text-title`,
    `data-text-alt` and `data-text-placeholder` into those attributes. `{app}` is the name in marin.yml; an element's
    `data-text-values='{"n": 2}'` gives other slots. The words are in the HTML, so the page reads with no script.
  - draws each tab list in tabs.json (tabs.schema.json) between `<!-- BEGIN generated tabs: list-id -->` and
    `<!-- END generated tabs -->`.
  - writes the app's word list, for marinText, between `<!-- BEGIN generated text ... -->` and `<!-- END generated text -->`
    in the page's head, as `<script type="application/json" id="marin-text">`. An app with no text.json needs no block.
It checks what the schema cannot: an app key that changes a shell key the shell does not let it change, sentence case on
labels, tabs and buttons, a key a page or a tab list names that no list has, a tab with no panel, and a translation
(text.es.json) with a key the English list lacks or misses, or with other slots. It lists translated keys whose English
changed since the translation was made. Uses only the Python standard library, so an app's check needs nothing installed.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import importlib.util
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKIP = {"vendor", "node_modules", "tests", "archive", "learning", "packages", "docs", ".git", "build", "dist",
        "feeds", "data", "examples", "plans", "fixtures", "__pycache__"}
# Installed in an app, the schemas and the shell's list sit beside this script; in the shell's checkout they are the
# pinned Marin UI copies and src/text.json.
SHELL_TEXT = [HERE / "text.json", HERE.parent / "src/text.json"]


def schema_path(name: str) -> Path | None:
    return next((c for c in (HERE / name, HERE.parent / "vendor/marin-ui" / name) if c.is_file()), None)


ATTRIBUTES = ("aria-label", "title", "alt", "placeholder")
LABEL_KEY = re.compile(r"^(tabs|action)\.|^form(\.[a-zA-Z0-9]+)*\.(label|legend|button)$")
SLOT = re.compile(r"\{([a-zA-Z][a-zA-Z0-9]*)\}")
PLURAL_FORMS = ("zero", "one", "two", "few", "many", "other")
# Words that keep their capitals in a label. An entry adds its own with "names".
NAMES = {"MarinOS", "Marin", "County", "JavaScript", "GitHub", "Google", "Lighthouse", "PageSpeed", "Insights", "Excel", "Word",
         "PowerPoint", "OpenDocument", "Markdown", "GeoJSON", "WebP", "Escape", "Enter", "Command", "Control", "Share", "Copy",
         "Download", "Compare", "Print", "Bookmark", "Add", "Update", "Spanish", "English", "Español", "I"}
TEXT_BEGIN = re.compile(r"^([ \t]*)<!-- BEGIN generated text[^>]*-->[ \t]*\n", re.M)
TEXT_END = re.compile(r"^[ \t]*<!-- END generated text -->", re.M)
TABS_BEGIN = re.compile(r"^([ \t]*)<!-- BEGIN generated tabs: ([a-z0-9-]+) -->[ \t]*\n", re.M)
TABS_END = re.compile(r"^[ \t]*<!-- END generated tabs -->", re.M)


def _validator():
    """The schema checker the filter-column audit uses (it ships beside this script)."""
    sys.dont_write_bytecode = True  # no __pycache__ in vendor/marinos/: the install check lists every file there
    spec = importlib.util.spec_from_file_location("audit_filter_column", HERE / "audit-filter-column.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.validate


def read_json(path: Path, problems: list[str], label: str):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        problems.append(f"{label} is not JSON: {error}")
        return None


def schema_problems(data, name: str, label: str) -> list[str]:
    path = schema_path(name)
    if path is None:
        return [f"{name} was not found beside this script; reinstall the shell"]
    schema = json.loads(path.read_text(encoding="utf-8"))
    return [f"{label}: {p}" for p in _validator()(schema, data, schema)]


def forms_of(entry) -> list[str]:
    """Every string an entry holds: its words, or each plural form."""
    if isinstance(entry, str):
        return [entry]
    if isinstance(entry, dict):
        return [entry[k] for k in ("text", *PLURAL_FORMS) if isinstance(entry.get(k), str)]
    return []


def fingerprint(entry) -> str:
    """Eight characters that change when an English entry's words change (a translation keeps it in "from")."""
    words = {k: entry[k] for k in ("text", *PLURAL_FORMS) if isinstance(entry, dict) and k in entry} if isinstance(entry, dict) else entry
    return hashlib.sha256(json.dumps(words, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:8]


def case_problems(key: str, entry) -> list[str]:
    """A label, tab or button is in sentence case: after the first word, only names keep a capital."""
    if not LABEL_KEY.search(key):
        return []
    names = NAMES | set(entry.get("names", [])) if isinstance(entry, dict) else NAMES
    found = []
    for words in forms_of(entry):
        plain = SLOT.sub("", words)
        for clause in re.split(r"[:(]\s*", plain):
            for word in re.findall(r"[A-Za-zÀ-ÿ']+", clause)[1:]:
                if word[0].isupper() and not word.isupper() and word not in names and len(word) > 1:
                    found.append(f"{key}: \"{words}\" is not in sentence case (\"{word}\"); write it lower case, or list it in \"names\" if it is a name")
                    break
    return found


def read_lists(app: Path) -> tuple[dict, dict | None, dict, list[str], list[str]]:
    """The shell's words, the app's list (or None), the merged words by key, problems, and notes (stale translations)."""
    problems: list[str] = []
    notes: list[str] = []
    shell_path = next((c for c in SHELL_TEXT if c.is_file()), None)
    if shell_path is None:
        return {}, None, {}, ["text.json (the shell's word list) was not found beside this script; reinstall the shell"], notes
    shell = read_json(shell_path, problems, "the shell's text.json") or {}
    own_path = app / "text.json"
    is_shell = own_path.resolve() == shell_path.resolve() or (app / "src/text.json").resolve() == shell_path.resolve()
    lists = [("the shell's text.json", shell)]
    own = None
    if own_path.is_file() and not is_shell:
        own = read_json(own_path, problems, "text.json")
        if own is not None:
            lists.append(("text.json", own))
    for label, data in lists:
        problems += schema_problems(data, "text.schema.json", label)
        if isinstance(data, dict) and isinstance(data.get("text"), dict):
            for key, entry in data["text"].items():
                problems += [f"{label}: {p}" for p in case_problems(key, entry)]
    shell_text = shell.get("text", {}) if isinstance(shell, dict) else {}
    merged = dict(shell_text)
    if own and isinstance(own.get("text"), dict):
        for key, entry in own["text"].items():
            base = shell_text.get(key)
            if base is not None and not (isinstance(base, dict) and base.get("overridable")):
                problems.append(f"text.json: \"{key}\" is the shell's wording and cannot be changed by an app")
            merged[key] = entry
    # Translations: text.es.json and the like, next to the English list the app (or the shell) keeps.
    english_dir = shell_path.parent if is_shell else app
    english = shell_text if is_shell else (own or {}).get("text", {})
    for path in sorted(english_dir.glob("text.*.json")):
        data = read_json(path, problems, path.name)
        if not isinstance(data, dict):
            continue
        problems += schema_problems(data, "text.schema.json", path.name)
        theirs = data.get("text", {}) if isinstance(data.get("text"), dict) else {}
        for key in sorted(set(english) - set(theirs)):
            problems.append(f"{path.name}: \"{key}\" is in text.json but not translated")
        for key in sorted(set(theirs) - set(english)):
            problems.append(f"{path.name}: \"{key}\" is not in text.json")
        for key in sorted(set(theirs) & set(english)):
            want = {s for words in forms_of(english[key]) for s in SLOT.findall(words)}
            have = {s for words in forms_of(theirs[key]) for s in SLOT.findall(words)}
            if want != have:
                problems.append(f"{path.name}: \"{key}\" has the slots {sorted(have)}, but the English has {sorted(want)}")
            made_from = theirs[key].get("from") if isinstance(theirs[key], dict) else None
            if made_from != fingerprint(english[key]):
                notes.append(f"{path.name}: \"{key}\" was translated from other English; check it (then set \"from\": \"{fingerprint(english[key])}\")")
    return shell_text, own, merged, problems, notes


def read_tabs(app: Path, merged: dict) -> tuple[dict, list[str]]:
    path = app / "tabs.json"
    if not path.is_file():
        return {}, []
    problems: list[str] = []
    data = read_json(path, problems, "tabs.json")
    if data is None:
        return {}, problems
    problems += schema_problems(data, "tabs.schema.json", "tabs.json")
    if problems:
        return {}, problems
    lists = {}
    seen: list[str] = []
    for one in data["lists"]:
        if one["id"] in lists:
            problems.append(f"tabs.json: the list id \"{one['id']}\" is used more than once")
        lists[one["id"]] = one
        if sum(1 for tab in one["tabs"] if tab.get("selected")) > 1:
            problems.append(f"tabs.json: {one['id']} has more than one tab selected")
        for key in [one["label"], *(tab["text"] for tab in one["tabs"])]:
            if key not in merged:
                problems.append(f"tabs.json: {one['id']} names \"{key}\", which is in no word list")
        seen += [tab["id"] for tab in one["tabs"]]
        icons = next((d for d in (HERE / "icons/lucide", HERE.parent / "vendor/icons/lucide") if d.is_dir()), None)
        for tab in one["tabs"]:
            if icons and tab.get("icon") and not (icons / f"{tab['icon']}.svg").is_file():
                problems.append(f"tabs.json: the icon \"{tab['icon']}\" is not one the shell has (vendor/marinos/icons/lucide/)")
    for value in sorted({v for v in seen if seen.count(v) > 1}):
        problems.append(f"tabs.json: the tab id \"{value}\" is used more than once (tab ids are page ids: tab-{value})")
    return lists, problems


def form_problems(app: Path, merged: dict) -> list[str]:
    path = app / "form.json"
    if not path.is_file():
        return []
    problems: list[str] = []
    data = read_json(path, problems, "form.json")
    if data is None:
        return problems
    problems += schema_problems(data, "form.schema.json", "form.json")
    keys = re.findall(r'"((?:form|action|error)(?:\.[a-zA-Z0-9]+)+)"', json.dumps(data))
    problems += [f"form.json names \"{k}\", which is in no word list" for k in sorted(set(keys)) if k not in merged]
    return problems


def app_name(app: Path) -> str:
    manifest = app / "marin.yml"
    if not manifest.is_file():
        return ""
    in_project = False
    for line in manifest.read_text(encoding="utf-8").splitlines():
        if re.match(r"^project:\s*$", line):
            in_project = True
            continue
        if in_project and line and not line.startswith((" ", "\t")):
            break
        match = re.match(r"^\s+name:\s*(.+?)\s*$", line) if in_project else None
        if match:
            return match.group(1).strip("\"'")
    return ""


def words_for(merged: dict, key: str, values: dict) -> str | None:
    entry = merged.get(key)
    if entry is None:
        return None
    if isinstance(entry, str):
        chosen = entry
    elif isinstance(entry.get("text"), str):
        chosen = entry["text"]
    else:
        count = values.get("count")
        form = "one" if count == 1 else "zero" if count == 0 and "zero" in entry else "other"
        chosen = entry.get(form) or entry.get("other", "")
    return SLOT.sub(lambda m: str(values.get(m.group(1), m.group(0))), chosen)


OPEN_TAG = re.compile(r"<([a-zA-Z][a-zA-Z0-9-]*)\b([^<>]*?\sdata-text(?:-[a-z-]+)?=\"[^\"]*\"[^<>]*)>")


def fill_page(page: str, merged: dict, app: str, lists: dict, own: dict | None, rel: str) -> tuple[str, list[str]]:
    problems: list[str] = []
    out: list[str] = []
    at = 0
    for match in OPEN_TAG.finditer(page):
        tag, attrs = match.group(1), match.group(2)
        given = re.search(r"""\sdata-text-values=(?:"([^"]*)"|'([^']*)')""", attrs)
        try:
            values = json.loads(html.unescape(given.group(1) or given.group(2))) if given else {}
        except ValueError:
            problems.append(f"{rel}: data-text-values on <{tag}> is not JSON")
            values = {}
        values = {"app": app, **values}
        new_attrs = attrs
        for name in ATTRIBUTES:
            key_match = re.search(rf'\sdata-text-{name}="([^"]*)"', attrs)
            if not key_match:
                continue
            words = words_for(merged, key_match.group(1), values)
            if words is None:
                problems.append(f"{rel}: data-text-{name}=\"{key_match.group(1)}\" is in no word list")
                continue
            value = html.escape(words, quote=True)
            if re.search(rf'\s{name}="[^"]*"', new_attrs):
                new_attrs = re.sub(rf'(\s{name}=)"[^"]*"', lambda m: f'{m.group(1)}"{value}"', new_attrs, count=1)
            else:
                new_attrs = f'{new_attrs} {name}="{value}"'
        out.append(page[at:match.start()])
        out.append(f"<{tag}{new_attrs}>")
        at = match.end()
        key_match = re.search(r'\sdata-text="([^"]*)"', attrs)
        if key_match:
            close = page.find(f"</{tag}>", at)
            inner = page[at:close] if close >= 0 else ""
            if close < 0 or "<" in inner:
                problems.append(f"{rel}: <{tag} data-text=\"{key_match.group(1)}\"> must hold only words and its closing tag")
                continue
            words = words_for(merged, key_match.group(1), values)
            if words is None:
                problems.append(f"{rel}: data-text=\"{key_match.group(1)}\" is in no word list")
                continue
            out.append(html.escape(words, quote=False))
            at = close
    out.append(page[at:])
    page = "".join(out)

    # Tab lists.
    pieces = []
    at = 0
    for begin in TABS_BEGIN.finditer(page):
        end = TABS_END.search(page, begin.end())
        indent, list_id = begin.group(1), begin.group(2)
        if end is None:
            problems.append(f"{rel}: <!-- BEGIN generated tabs: {list_id} --> has no <!-- END generated tabs -->")
            continue
        one = lists.get(list_id)
        if one is None:
            problems.append(f"{rel}: tabs.json has no list \"{list_id}\"")
            continue
        chosen = next((tab["id"] for tab in one["tabs"] if tab.get("selected")), one["tabs"][0]["id"])
        rows = [f'{indent}<div class="tab-list" role="tablist" aria-label="{html.escape(words_for(merged, one["label"], {"app": app}) or "", quote=True)}" data-tabs="{list_id}">\n']
        for tab in one["tabs"]:
            on = tab["id"] == chosen
            icon = f' data-icon="{tab["icon"]}"' if tab.get("icon") else ""
            rows.append(f'{indent}  <button type="button" class="tab-button" role="tab" id="tab-{tab["id"]}" data-tab="{tab["id"]}" '
                        f'aria-controls="panel-{tab["id"]}" aria-selected="{"true" if on else "false"}"{"" if on else " tabindex=\"-1\""}{icon}>'
                        f'{html.escape(words_for(merged, tab["text"], {"app": app}) or "", quote=False)}</button>\n')
            if not re.search(rf'\sid="panel-{tab["id"]}"', page):
                problems.append(f"{rel}: the tab \"{tab['id']}\" has no panel (<div id=\"panel-{tab['id']}\" role=\"tabpanel\" aria-labelledby=\"tab-{tab['id']}\">)")
        rows.append(f"{indent}</div>\n")
        pieces += [page[at:begin.end()], "".join(rows)]
        at = end.start()
    pieces.append(page[at:])
    page = "".join(pieces)

    # The app's word list, for marinText.
    begin = TEXT_BEGIN.search(page)
    if begin:
        end = TEXT_END.search(page, begin.end())
        if end is None:
            problems.append(f"{rel}: <!-- BEGIN generated text --> has no <!-- END generated text -->")
        else:
            # Notes and checker fields are for writers: the page gets the words alone.
            def slim(entry):
                if not isinstance(entry, dict):
                    return entry
                kept = {k: v for k, v in entry.items() if k not in ("note", "names", "from")}
                return kept["text"] if set(kept) == {"text"} else kept
            body = {"lang": (own or {}).get("lang", "en"), "text": {k: slim(v) for k, v in (own or {}).get("text", {}).items()}}
            data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
            page = page[:begin.end()] + f'{begin.group(1)}<script type="application/json" id="marin-text">{data}</script>\n' + page[end.start():]
    elif own and own.get("text") and (" data-text" in page or "generated tabs" in page):
        problems.append(f"{rel}: the app has its own text.json but the page has no <!-- BEGIN generated text --> block in its head")
    return page, problems


def pages(app: Path):
    for path in sorted(app.rglob("*.html")):
        rel = path.relative_to(app).parts
        if not SKIP & set(rel[:-1]) and not rel[0].startswith("."):
            yield path


def run(app: Path, check: bool) -> tuple[list[str], list[str], int]:
    """Problems, notes and how many pages were written (or are out of date, with check)."""
    shell, own, merged, problems, notes = read_lists(app)
    lists, tab_problems = read_tabs(app, merged)
    problems += tab_problems + form_problems(app, merged)
    if problems:
        return problems, notes, 0
    changed = 0
    name = app_name(app)
    for path in pages(app):
        page = path.read_text(encoding="utf-8")
        if " data-text" not in page and "generated tabs" not in page and "generated text" not in page:
            continue
        rel = path.relative_to(app).as_posix()
        wanted, found = fill_page(page, merged, name, lists, own, rel)
        problems += found
        if not found and wanted != page:
            changed += 1
            if check:
                problems.append(f"{rel} does not match the word lists; run python3 vendor/marinos/build-text.py .")
            else:
                path.write_text(wanted, encoding="utf-8")
    return problems, notes, changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("app", type=Path, nargs="?", default=Path("."))
    parser.add_argument("--check", action="store_true", help="change nothing; exit 1 when anything is wrong")
    args = parser.parse_args()
    problems, notes, changed = run(args.app.resolve(), args.check)
    for line in problems:
        print(line)
    for line in notes:
        print(f"NOTE: {line}")
    if not problems:
        print("Words and tabs match the word lists." if args.check else f"Wrote the words and tabs into {changed} page(s).")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
