#!/usr/bin/env python3
"""List words a person sees that are typed into an app's pages, scripts or build scripts instead of a word list.

    python3 vendor/marinos/audit-text.py .                    # report
    python3 vendor/marinos/audit-text.py . --fail             # exit 1 on anything new, or a fixed entry still in the baseline
    python3 vendor/marinos/audit-text.py . --write-baseline   # write text-baseline.json from what the app has today

Every word a person sees comes from the shell's word list, the app's `text.json`, the app's data or a schema file the
shell draws from (marin-digital-standards product-design/schema-first.md). This finds:
  - visible text in an HTML page outside generated blocks (`<!-- BEGIN generated ... -->`), and the words in its
    `aria-label`, `title`, `alt` and `placeholder` attributes. An element with `data-text="key"` (or an attribute
    with `data-text-aria-label="key"` and the like) is filled by build-text.py and is not listed.
  - a sentence-like string in the app's own JavaScript (a capital letter and a word, or words that end in . ? ! or …).
    Strings compared with `===` or `case`, `console` lines and thrown errors are left out: a developer reads those.
  - a sentence-like string in a build script (`build*.py`, `generate*.py`, `gen_*.py`), leaving out docstrings,
    `print`, `raise`, `sys.exit` and argument help.
  - a `data-text` key that is in neither the shell's word list nor the app's.
A line can be left out with a `text-audit: allow (reason)` comment on it or on the line before it.

An app starts with a `text-baseline.json` of what it has today. With --fail, the audit fails on anything not in the
baseline and on a baseline entry that is no longer found, so the count only goes down. When an app reaches zero its
baseline is deleted and the audit runs strict. Uses only the Python standard library.
"""
from __future__ import annotations

import argparse
import ast
import json
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

SKIP = {"vendor", "node_modules", "tests", "archive", "learning", "packages", "docs", ".git", "build", "dist",
        "feeds", "data", "examples", "plans", "fixtures", "__pycache__"}
HERE = Path(__file__).resolve().parent
BASELINE = "text-baseline.json"
ALLOW = "text-audit: allow"
VISIBLE_ATTRS = ("aria-label", "title", "alt", "placeholder")
# Elements whose content is not shown as words, or is drawn from data the audit does not own.
HIDDEN_ELEMENTS = {"script", "style", "svg", "head", "title", "code", "pre", "kbd", "samp", "math"}
KEYS = {"Escape", "Enter", "Tab", "Home", "End", "Space", "Backspace", "Delete", "PageUp", "PageDown",
        "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Shift", "Control", "Alt", "Meta"}
WORD = re.compile(r"[A-Za-z]{2}")
# No repeated group inside a repeat: a run of " ," that fails must not take exponential time.
SENTENCE = re.compile(r"^(?:[A-Z][a-z'’]*|[A-Z]{2,}s?|I)[ ,:;/-]+\S|[a-z]{2,}(?:[ ,][ \S]*\S)?[.?!…]$|^[A-Z][a-z]+$")
PROSE = re.compile(r"^[A-Za-z§][A-Za-z'’ ,.:;!?…()§\-]*$")
CAMEL = re.compile(r"^[A-Za-z]*[a-z][A-Z][A-Za-z]*$")


def source_files(app: Path, suffixes: set[str]):
    for path in sorted(app.rglob("*")):
        rel = path.relative_to(app).parts
        if path.is_file() and path.suffix in suffixes and not SKIP & set(rel[:-1]) and not rel[0].startswith("."):
            yield path


def is_sentence_like(text: str) -> bool:
    text = re.sub(r"\$\{[^}]*\}|\{[a-z][A-Za-z]*\}|\{…\}", "§", text).strip()
    if not WORD.search(text) or text in KEYS or CAMEL.match(text):
        return False
    if re.search(r"[=<>{}\[\]#@\\]|^\.|https?:|^[\w.-]+\.(?:js|css|json|html|py|md|svg|png)$|^[a-z]+[-_][a-z_-]+$", text):
        return False
    if re.fullmatch(r"[A-Z][A-Z0-9_]+", text) or "/" in text and " " not in text:
        return False
    if " " not in text and re.search(r"\w\.[\w§]|§\.", text):
        return False  # a key, a file name or an address: "status.ready", "{…}marin.yml"
    if SENTENCE.search(text):
        return True
    # Words around a slot: "{x} home page", "{x}, high to low". A plain run of lower-case words with no slot is
    # usually code (class names, a token list), so it is not counted.
    words = re.findall(r"[A-Za-z]{2,}", text)
    return "§" in text and len(words) >= 2 and not re.search(r"\w-\w", text) and bool(PROSE.match(text))


def allowed_lines(lines: list[str]) -> set[int]:
    """Line numbers (1-based) a `text-audit: allow` comment covers: its own and the next."""
    found = set()
    for number, line in enumerate(lines, 1):
        if ALLOW in line:
            found.update({number, number + 1})
    return found


# --- JavaScript -----------------------------------------------------------------------------------------------------

REGEX_BEFORE = set("(,=:[!&|?{};+-*%<>~^") | {""}
REGEX_KEYWORDS = {"return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"}


def _skip_template(text: str, i: int) -> tuple[int, str, list[tuple[int, int]]]:
    """From the opening backtick at i: the index after the closing one, the words with each ${...} as ${}, and the
    spans of the expressions (scanned on their own for strings)."""
    j, words, spans, n = i + 1, [], [], len(text)
    while j < n and text[j] != "`":
        if text[j] == "\\":
            words.append(text[j:j + 2])
            j += 2
            continue
        if text.startswith("${", j):
            start, k, depth = j + 2, j + 2, 1
            while k < n and depth:
                c = text[k]
                if c in "\"'":
                    k += 1
                    while k < n and text[k] != c:
                        k += 2 if text[k] == "\\" else 1
                elif c == "`":
                    k = _skip_template(text, k)[0] - 1
                elif c == "/" and text[k + 1:k + 2] not in ("/", "*") and (text[start:k].rstrip()[-1:] or "(") in "(,=:[!&|?{};":
                    k = _skip_regex(text, k) - 1
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                k += 1
            spans.append((start, k - 1))
            words.append("${}")
            j = k
            continue
        words.append(text[j])
        j += 1
    return j + 1, "".join(words), spans


def _skip_regex(text: str, i: int) -> int:
    """From the opening slash of a regex literal at i: the index after its flags."""
    j, in_class, n = i + 1, False, len(text)
    while j < n and text[j] != "\n":
        if text[j] == "\\":
            j += 2
            continue
        if text[j] == "[":
            in_class = True
        elif text[j] == "]":
            in_class = False
        elif text[j] == "/" and not in_class:
            break
        j += 1
    j += 1
    while j < n and text[j].isalpha():
        j += 1
    return j


def js_strings(text: str, offset: int = 0, full: str | None = None):
    """Yield (line, value, before) for each string and template literal in JavaScript.

    `before` is the code just before the literal on its line, so a caller can skip comparisons and console lines.
    A template literal is yielded whole, with each ${...} as ${}; the code inside ${...} is scanned too.
    """
    full = text if full is None else full
    i, n = 0, len(text)
    last = ""  # the last significant token, to tell a regex literal from division

    def line_of(pos: int) -> int:
        return full.count("\n", 0, offset + pos) + 1

    def before(pos: int) -> str:
        start = full.rfind("\n", 0, offset + pos) + 1
        return full[start:offset + pos]

    while i < n:
        ch = text[i]
        if ch in " \t\r\n":
            i += 1
            continue
        if text.startswith("//", i):
            end = text.find("\n", i)
            i = n if end == -1 else end
            continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        if ch in "\"'":
            j = i + 1
            while j < n and text[j] != ch and text[j] != "\n":
                j += 2 if text[j] == "\\" else 1
            yield line_of(i), _unescape(text[i + 1:j]), before(i)
            i, last = j + 1, "str"
            continue
        if ch == "`":
            end, words, spans = _skip_template(text, i)
            yield line_of(i), _unescape(words), before(i)
            for start, stop in spans:
                yield from js_strings(text[start:stop], offset + start, full)
            i, last = end, "str"
            continue
        if ch == "/":
            if last in REGEX_BEFORE or last in REGEX_KEYWORDS:
                i, last = _skip_regex(text, i), "regex"
                continue
            i, last = i + 1, "/"
            continue
        match = re.match(r"[A-Za-z_$][\w$]*|\d[\w.]*|\S", text[i:i + 200])
        token = match.group(0)
        if token in (")", "]"):
            last = ")"
        elif token in REGEX_KEYWORDS or not (token[0].isalnum() or token[0] in "_$"):
            last = token
        else:
            last = "id"
        i += len(token)


def _unescape(value: str) -> str:
    return re.sub(r"\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1) or m.group(2), 16)), value).replace("\\'", "'").replace('\\"', '"')


DEV_BEFORE = re.compile(r"(?:console\.\w+|new Error|Error|TypeError|RangeError|componentWarning|warn)\s*\([^)]*$|"
                        r"(?:===|!==|==|!=|\bcase)\s*$|\bkey\s*$|addEventListener\(\s*$|dispatchEvent\(new \w+\(\s*$|"
                        r"\bcode\s*$|\btype\s*[:=]\s*$|(?:querySelector(?:All)?|closest|matches|getAttribute|setAttribute|"
                        r"hasAttribute|removeAttribute|toggleAttribute|createElement|marinText|dataset)\(\s*$")


def audit_js(path: Path, rel: str) -> list[tuple[str, str]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    allowed = allowed_lines(text.splitlines())
    found = []
    for line, value, before in js_strings(text):
        if line in allowed or DEV_BEFORE.search(before):
            continue
        shown = re.sub(r"<[^>]+>", " ", value) if "<" in value else value
        shown = shown.replace("${}", "{…}").strip()
        if "<" in value:
            for piece in re.split(r"\s{2,}", shown):
                if piece and is_sentence_like(piece):
                    found.append((rel, piece))
        elif is_sentence_like(value.replace("${}", "{…}")):
            found.append((rel, shown))
    return found


# --- Python build scripts -------------------------------------------------------------------------------------------

DEV_CALLS = {"print", "exit", "add_argument", "ArgumentParser", "warn", "error", "fail", "require", "info", "debug"}


def audit_py(path: Path, rel: str) -> list[tuple[str, str]]:
    source = path.read_text(encoding="utf-8", errors="replace")
    allowed = allowed_lines(source.splitlines())
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return []
    skip: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.ClassDef, ast.AsyncFunctionDef)) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                skip.add(id(first.value))
        if isinstance(node, ast.Raise) or isinstance(node, ast.Assert):
            skip.update(id(n) for n in ast.walk(node))
        if isinstance(node, ast.Call):
            name = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", "")
            if name in DEV_CALLS or name.endswith("Error"):
                skip.update(id(n) for n in ast.walk(node))
        if isinstance(node, ast.Compare):
            skip.update(id(n) for n in node.comparators)
    found = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in skip:
            if node.lineno in allowed:
                continue
            value = node.value
            if "<" in value:
                for piece in re.split(r"\s{2,}", re.sub(r"<[^>]+>", "  ", value)):
                    if piece.strip() and is_sentence_like(piece.strip()):
                        found.append((rel, piece.strip()))
            elif is_sentence_like(value):
                found.append((rel, value.strip()))
    return found


# --- HTML -----------------------------------------------------------------------------------------------------------

GENERATED = re.compile(r"<!--\s*BEGIN generated[^>]*-->.*?<!--\s*END generated[^>]*-->", re.S)


class _Text(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}

    def __init__(self, allowed: set[int]):
        super().__init__(convert_charrefs=True)
        self.allowed = allowed
        self.stack: list[tuple[str, bool]] = []  # (tag, words here are skipped)
        self.found: list[str] = []
        self.keys: list[str] = []

    def skipping(self) -> bool:
        return any(skip for _, skip in self.stack)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        line = self.getpos()[0]
        skip = tag in HIDDEN_ELEMENTS or "data-text" in attrs or attrs.get("aria-hidden") == "true" or line in self.allowed
        for name, value in attrs.items():
            if name == "data-text" or name.startswith("data-text-") and name[10:] in VISIBLE_ATTRS:
                if value:
                    self.keys.append(value)
        if not self.skipping() and line not in self.allowed:
            for name in VISIBLE_ATTRS:
                value = (attrs.get(name) or "").strip()
                if value and f"data-text-{name}" not in attrs and WORD.search(value):
                    self.found.append(value)
        if tag not in self.VOID:
            self.stack.append((tag, skip))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID and self.stack and self.stack[-1][0] == tag:
            self.stack.pop()

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        text = " ".join(data.split())
        if text and WORD.search(text) and not self.skipping() and self.getpos()[0] not in self.allowed:
            self.found.append(text)


def html_findings(text: str) -> tuple[list[str], list[str]]:
    """Visible words outside generated blocks, and the data-text keys the page names."""
    keys = re.findall(r'\bdata-text(?:-(?:' + "|".join(VISIBLE_ATTRS) + r'))?="([^"]+)"', text)
    blanked = GENERATED.sub(lambda m: re.sub(r"[^\n]", " ", m.group(0)), text)
    parser = _Text(allowed_lines(text.splitlines()))
    parser.feed(blanked)
    return parser.found, keys


# --- Word lists -----------------------------------------------------------------------------------------------------

def known_keys(app: Path) -> set[str] | None:
    keys: set[str] = set()
    shell = next((c for c in (HERE / "text.json", HERE.parent / "src/text.json") if c.is_file()), None)
    if shell is None:
        return None
    keys.update(json.loads(shell.read_text(encoding="utf-8")).get("text", {}))
    own = app / "text.json"
    if own.is_file() and own.resolve() != shell.resolve():
        try:
            keys.update(json.loads(own.read_text(encoding="utf-8")).get("text", {}))
        except ValueError:
            pass
    return keys


def audit(app: Path) -> tuple[Counter, list[str]]:
    """What the app has (file, text) -> count, and data-text keys that are in no word list."""
    found: list[tuple[str, str]] = []
    keys: list[tuple[str, str]] = []
    for path in source_files(app, {".html", ".js", ".mjs", ".py"}):
        rel = path.relative_to(app).as_posix()
        if path.suffix == ".html":
            words, page_keys = html_findings(path.read_text(encoding="utf-8", errors="replace"))
            found += [(rel, w) for w in words]
            keys += [(rel, k) for k in page_keys]
        elif path.suffix == ".py":
            if re.match(r"(build|generate|gen_|gen-)", path.name) and path.name != "build-text.py":
                found += audit_py(path, rel)
        elif path.name != "sw.js" and "worker" not in path.name:  # a service worker shows no words
            found += audit_js(path, rel)
    known = known_keys(app)
    missing = [] if known is None else sorted({f"{rel}: data-text key \"{k}\" is in no word list" for rel, k in keys if k not in known})
    return Counter(found), missing


def read_baseline(app: Path) -> Counter:
    path = app / BASELINE
    if not path.is_file():
        return Counter()
    data = json.loads(path.read_text(encoding="utf-8"))
    return Counter({(e["file"], e["text"]): e.get("count", 1) for e in data.get("entries", [])})


def write_baseline(app: Path, found: Counter) -> None:
    entries = [{"file": f, "text": t, **({"count": c} if c > 1 else {})} for (f, t), c in sorted(found.items())]
    data = {"note": "Typed text this app had when the text audit began. Move each into text.json and remove it here; "
                    "audit-text.py --fail fails on anything new and on an entry that is fixed but still listed.",
            "entries": entries}
    (app / BASELINE).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def problems(app: Path) -> tuple[list[str], int]:
    found, missing = audit(app)
    baseline = read_baseline(app)
    lines = list(missing)
    for (rel, text), count in sorted(found.items()):
        extra = count - baseline.get((rel, text), 0)
        if extra > 0:
            lines.append(f"{rel}: \"{text}\"" + (f" ({extra} more than the baseline)" if baseline.get((rel, text)) else ""))
    for (rel, text), count in sorted(baseline.items()):
        if found.get((rel, text), 0) < count:
            lines.append(f"{BASELINE}: \"{text}\" in {rel} is fixed; remove it from the baseline")
    return lines, sum(found.values())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("app", type=Path, nargs="?", default=Path("."))
    parser.add_argument("--fail", action="store_true", help="exit 1 when anything new is found or the baseline is stale")
    parser.add_argument("--write-baseline", action="store_true", help=f"write {BASELINE} from what the app has today")
    parser.add_argument("--count", action="store_true", help="print only the number of typed texts (for sweep-apps.py)")
    args = parser.parse_args()
    app = args.app.resolve()
    if args.write_baseline:
        found, missing = audit(app)
        for line in missing:
            print(line)
        if found:
            write_baseline(app, found)
            print(f"Wrote {BASELINE} with {sum(found.values())} typed texts.")
        elif (app / BASELINE).is_file():
            (app / BASELINE).unlink()
            print(f"Nothing typed is left; deleted {BASELINE}. The audit is strict now.")
        return 1 if missing else 0
    lines, total = problems(app)
    if args.count:
        print(total)
        return 0
    for line in lines:
        print(line)
    if not lines:
        print(f"Text: nothing new ({total} typed texts in the baseline)." if total else "Text: every word comes from a word list.")
    return 1 if lines and args.fail else 0


if __name__ == "__main__":
    sys.exit(main())
