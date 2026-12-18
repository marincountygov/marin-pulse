# Marin Wrapped plan

**App:** Marin Pulse (https://marincountygov.github.io/marin-pulse/)
**Feature:** Wrapped, a yearly "by the numbers" story for a County department, division or program
**Pilot:** Legislative Affairs Wrapped 2026
**Status:** Reviewed against the repos on 2026-12-17. Open questions at the end. Not started.

## 1. Goal

Add a Wrapped section to Marin Pulse. Each team gets one page per year: big numbers on bold cards, shown as a grid and as a slide show. The first is Legislative Affairs 2026.

**Rule that drives everything:** a new team adds one JSON file in marin-data and runs the build. No code changes.

## 2. What the repo review found

These change the original plan.

- **Pulse has no build framework, but its pages are generated.** `scripts/build-organization.js` writes every section page from marin-data copies. Wrapped pages are generated the same way, by a new `scripts/build-wrapped.js` that the same build runs. Never edit generated pages.
- **Data lives in marin-data, not in Pulse.** marin-data is the one source for all apps. Wrapped files go there, with a schema in `schemas/` and a check script, and reach Pulse through `consumers.json` copies like projects do. The plan's `data/wrapped/` inside Pulse is dropped.
- **Legislative Affairs is a program, not a department.** marin-data has it as the program "Legislative and Intergovernmental Affairs" (`program/county-executive-legislative-and-intergovernmental-affairs`) under the County Executive. So a Wrapped file points at a marin-data `@id` (organization or program), not a free-text `departmentId`. The page links to that program's Pulse page, and that page links back.
- **Page addresses follow Pulse's flat pattern.** Pulse pages are `section/<id>.html`, one folder deep, and `catalog-built` in `marin.yml` and the tests expect that. So: `wrapped/index.html` and `wrapped/legislative-affairs-2026.html`, not `/wrapped/legislative-affairs/2026/`.
- **Slide links use slide ids, not numbers.** `?slide=3` breaks when slides are reordered. A slide link is `?slide=meetings#meetings`: with JavaScript it opens the slide show on that slide; without it the browser jumps to that card.
- **No breadcrumbs.** MarinOS pages never have them. Drop from the plan.
- **No "View" in labels.** The button is "Present", not "View presentation".
- **No intro copy above the content.** Pulse section pages use a hero with an h1 and the standard `lede()` line, then the list. Anything more goes in About.
- **Navigation is a home card.** Pulse's header has no section tabs. "Appears in navigation" means a Wrapped card in `home.json`.
- **Shared pieces already exist; reuse them.**
  - Share, Copy link and Print: `<marin-actions>`. No hand-built Copy link button.
  - Fullscreen: the Expand pattern from `<marin-actions>` (named modal dialog, Tab kept inside, Escape closes, focus returns, browser fullscreen where it exists). The slide show is built on it.
  - Previous and Next: follow the Steps layout rules (Next is a solid button with words, like "Next: meetings"; Previous is icon-only with an `aria-label`; the first slide has no Previous and the last no Next; focus moves to the slide heading; a "Slide 2 of 8" line).
  - The landing page's list: `marinCard` / `cardList`, like Projects.
- **Wrapped cards break the card rules on purpose.** Shared cards have one size and three type sizes. Wrapped cards need oversized numbers and theme colors. They need a new, documented component in marin-ui (`docs/components.md`, "Wrapped slide"), not one-off CSS in Pulse.
- **Five of the seven icons are missing.** Pulse's vendored Lucide set has `mail` and `presentation`. `landmark`, `calendar-days`, `scroll-text`, `heart` and `circle-check` (Lucide renamed `check-circle`) must be added to marin-ui's `vendor/icons/lucide/` first, one file each, then synced.
- **Pulse pages have no Open Graph or canonical tags.** Social preview images would be new for every Pulse page, and Pulse is a staff alpha app. Proposed: leave them out of this MVP (question 3).
- **No new dependencies are needed.** The schema check is plain Python like `check_projects.py` (marin-data's main checks do not use the `jsonschema` package). Browser tests use the Playwright already in `tests/requirements.txt`.
- **Screen reader hand tests are deferred** to the separate screen reader plan. They do not block this work.

## 3. Pages

### Wrapped home: `wrapped/index.html`

- Hero: h1 "Wrapped", the standard `lede('wrapped')` line, `<marin-actions>`.
- One card per published Wrapped (`marinCard`): name, year as the small line, description as text, link to its page.
- Newest year first, then name A to Z.
- No empty cards for teams without one.

### One Wrapped: `wrapped/legislative-affairs-2026.html`

- Hero: h1 from the file's `title`, the year, a link to the program's Pulse page, a solid "Present" button, `<marin-actions>`.
- All eight cards in order, in a CSS grid: several columns on wide screens, one on phones. Each card is a `section` with `id` = slide id and an h2.
- Each card has a small "Present from here" icon button (named for its slide) that opens the slide show on that card.
- A Source section at the bottom, like other Pulse pages.
- With no JavaScript every card shows and the Present buttons stay hidden.

### Slide show (same page)

- Opens in a modal `dialog` built on the Expand pattern. One slide shows at a time; the others are `hidden`.
- Previous and Next per the Steps rules. Left and Right arrows, Home and End move between slides, only when focus is not in a form control. Escape closes.
- Swipe left and right with pointer events. Buttons always work, so a swipe is never required.
- Fullscreen button inside the dialog, using the Expand pattern's browser fullscreen.
- Address: each move updates `?slide=<id>` with `pushState`, so Back and Forward move between slides and a shared link opens that slide. Closing removes `?slide` and returns focus to the button that opened it.
- On each move, focus goes to the slide's h2, which is described by a hidden "Slide 3 of 8". No live region, so nothing is read twice.
- Page title while open: "Legislative Affairs Wrapped: Meetings (slide 3 of 8) | Marin Pulse".
- No autoplay. Slide changes fade only when `prefers-reduced-motion` is not set.

## 4. Legislative Affairs 2026 content

Use these words and numbers as given. Do not add or estimate.

| # | Slide id | Type | Headline | Number(s) and words | Icon |
|---|---|---|---|---|---|
| 1 | intro | intro | Legislative Affairs Wrapped | 2026. "Our year in policy, by the numbers." | landmark |
| 2 | comment-letters | metric | We had a lot to say. | 40+ comment letters sent | mail |
| 3 | meetings | metric | Calendars: full. | 38 (scheduled) meetings with state/federal officials and their staff | calendar-days |
| 4 | earmarks | metric | Bringing it home. | $4.9 million in state and federal earmarks | landmark |
| 5 | bills | comparison | Pen meets paper. | 10 bills we supported were signed into law, and 3 that we opposed weren't | scroll-text |
| 6 | reports | comparison | Research it. Write it. Present it. | 15 staff reports and 12 presentations to the Board of Supervisors | presentation |
| 7 | cemetery | metric | And the one closest to our hearts… | 1 cemetery we care about | heart |
| 8 | summary | summary | That's a wrap. | Lists slides 2 to 6. "See you in 2027." #LegislativeAffairsWrapped | circle-check |

- The "01 / 06" count is worked out from the order: only metric and comparison slides count. Slide 7 is a metric slide, so it is 06 / 06.
- The summary lists the slides it names (`highlightSlideIds`), each line built from that slide's numbers and words. It never repeats them. So the earmarks line reads "$4.9 million", not "$4.9M", and the meetings line keeps "(scheduled)".
- The summary's subtitle "Legislative Affairs · 2026" comes from the file's name and year.

## 5. Data: marin-data

### Files

- `marin-data/schemas/wrapped.schema.json`: JSON Schema draft 2020-12, shared by every team.
- `marin-data/wrapped/legislative-affairs-2026.json`: one file per team per year, named by its `id`.
- `marin-data/check_wrapped.py`: plain Python check, run by marin-data's checks.
- `marin-data/consumers.json`: copy `wrapped/*.json` to `marin-pulse/wrapped/data/`.

### A Wrapped file

```json
{
  "schemaVersion": "1.0.0",
  "id": "legislative-affairs-2026",
  "subject": "https://marincountygov.github.io/marin-data/id/program/county-executive-legislative-and-intergovernmental-affairs",
  "name": "Legislative Affairs",
  "year": 2026,
  "title": "Legislative Affairs Wrapped",
  "description": "Our year in policy, by the numbers.",
  "status": "draft",
  "updated": "2026-12-17",
  "source": { "text": "Provided by Legislative and Intergovernmental Affairs", "url": null },
  "closing": "See you in 2027.",
  "hashtag": "#LegislativeAffairsWrapped",
  "slides": []
}
```

- `id` is `<name slug>-<year>`, permanent once published.
- `subject` is an organization or program `@id` that exists in marin-data.
- `name` is what the team calls itself; the page links to the subject's own name and page.
- `status` is `draft` or `published`. The build skips drafts unless run with `--drafts`, for a local preview.

### A slide

- `id`: lowercase words with hyphens, unique in the file.
- `type`: `intro`, `metric`, `comparison` or `summary`.
- `headline`: required.
- `text`: optional plain text.
- `icon`: one of the icons in the allowed list.
- `theme`: `primary`, `secondary`, `accent` or `neutral`.
- `metrics`: one for `metric`, two for `comparison`, none for `intro` and `summary`.
- `highlightSlideIds`: `summary` only, each a metric or comparison slide in this file.
- `source`: optional, same shape as the file's.

No `accessibleSummary` field: the card's real text already says everything, so a second copy would drift.

### A metric

```json
{ "id": "comment-letters-sent", "value": 40, "display": "40+", "unit": "letters", "label": "comment letters sent", "qualifier": "at-least" }
```

- `value` is a number; `display` is what shows. They are kept apart, so 40+ is never treated as exactly 40.
- `qualifier`: `exact`, `at-least` or `about`. `at-least` must have a `display` ending in "+".
- `label` must read well after the number, alone and in the summary.
- `period` is optional.

### What the check fails on

- A missing or unknown field.
- A duplicate slide or metric id.
- A type, theme, icon or qualifier not on the allowed list.
- A metric count that does not match the slide type.
- A summary that names a missing slide, or a slide that is not metric or comparison.
- A `subject` not found in marin-data.
- A URL that is not `https://`.
- Any `<` or `>` in text (no HTML in content).
- A file name that does not match its `id`.

## 6. Look

- Use the Spotify Wrapped idea, not its look: huge numbers, few words, strong color, one idea per card.
- The four themes map to Marin tokens (`--app-brand`, `--app-accent` and the neutral surface tokens) in light and dark. No hex values in JSON.
- Every text and background pair is 4.5:1 or more in both themes, big numbers included. Add the pairs to marin-ui's `scripts/check-contrast.js`.
- Numbers scale with `clamp()` and wrap; nothing clips at 320 px or 200% zoom.
- Cards in the grid are the same height in a row; on a phone they are as tall as their content.
- Icons are inline Lucide SVG from the vendored set, `aria-hidden`. Plain CSS shapes for decoration. No image or animation library.

## 7. Accessibility (WCAG 2.2 AA, light and dark)

- One h1 per page; each card an h2.
- Native buttons with names; 44 px targets on slide controls; visible focus not hidden by the header.
- The modal keeps Tab inside and returns focus on close, like Expand.
- Color is never the only signal; the position is words ("Slide 3 of 8").
- Reduced motion respected; no autoplay.
- Forced colors: controls and cards keep borders.
- Works without JavaScript (the grid is the content).
- axe-core with wcag2a, wcag2aa, wcag21a, wcag21aa and wcag22aa on: Wrapped home, one Wrapped, the slide show open on slides 1, 5 and 8, light and dark. Zero violations.
- By hand: keyboard order, no trap outside the modal, 320 px, 200% zoom, text spacing, forced colors.
- Screen reader tests go in the separate screen reader plan. Do not claim more than AA.

## 8. Security

- Text is set as text. The generator escapes everything with `esc()`; the slide show script uses `textContent`, never `innerHTML` for content.
- Icons and themes come from fixed lists; the JSON never holds markup.
- Only `https://` links.
- No inline handlers; follows Pulse's existing Content Security Policy (`security.json`, `sync-security-meta.py`).
- No outside services or keys.

## 9. Where each part goes

- **marin-ui:** five Lucide icons; "Wrapped slide" section in `docs/components.md` (themes, number sizes, grid); contrast pairs.
- **marin-app-shell:** the slide show controller as a shared `[data-slides]` component built on Expand and the Steps pager, with its own audit and fixture test (see question 2). Shell release, then Pulse moves onto it.
- **marin-data:** schema, file, check, consumers entry.
- **marin-pulse:** `scripts/build-wrapped.js`, `wrapped/` pages and data copy, `home.json` card, link from the program page, `catalog-built` entry in `marin.yml`, tests.
- **marin-skills / template:** a short "Wrapped" note in the app-builder checklist, if the shell adds a new audit.

## 10. Build order

1. marin-ui: icons, Wrapped slide docs and CSS, contrast pairs. Release.
2. marin-app-shell: `[data-slides]` component, audit, fixture test. Release with the new marin-ui.
3. marin-data: schema, Legislative Affairs file, check, consumers entry. Done: the file has no `status`, because the first one went live before sign-off.
4. marin-pulse: move onto the new shell; generator, pages, home card, program page link, tests, docs. Preview with `--drafts`.
5. Legislative Affairs signs off on the numbers. Any fix goes in marin-data's file; Pulse picks it up on its next Data sync.

## 11. Tests

- `bash scripts/check.sh` in marin-pulse (includes `tests/test_generated.py`: one h1, no broken links, complete lists).
- `python3 check_wrapped.py` in marin-data, plus a bad-file test for each failure in section 5.
- New `tests/browser_wrapped.py` (Playwright): grid order, Present, every key, swipe, `?slide=` deep link, Back and Forward, Escape and focus return, no-JavaScript view, reduced motion, axe as in section 7.
- Shell fixture test for `[data-slides]`.
- Run browser checks one repo at a time.

### Done when

- Wrapped card on the Pulse home page; Wrapped home lists Legislative Affairs 2026.
- Eight cards in order, words and numbers exactly as in section 4.
- Grid and slide show both read the one JSON file.
- Mouse, keyboard and touch all work; slide links, Back and Forward work; Escape closes.
- Readable at 320 px; works without JavaScript.
- axe: zero violations in every state listed.
- No new dependencies; the rest of Pulse unchanged (`check.sh` passes).
- A test file for a second team builds a second page with no code change.

## 12. Contributor guide

Add `marin-data/wrapped/README.md`, short and plain:

1. Copy the last file; rename it `<name>-<year>.json`.
2. Find your `subject` id in Pulse (organization or program page, Data section).
3. Fill in slides: types, icons and themes allowed, and how labels must read after a number.
4. Pick a qualifier: exact, at-least or about.
5. Add a source.
6. Run `python3 check_wrapped.py`.
7. Preview: build Pulse with `--drafts` and open the local link.
8. Publish: set `status` to `published` and open a pull request.

No admin screen or CMS.

## 13. Not in this MVP

- A database, sign-in or CMS.
- Automatic data collection.
- Team-specific code.
- Complex animation; carousel libraries.
- Social preview images (one or per slide), Open Graph and canonical tags (question 3).
- Year-over-year comparisons; County-wide totals.
- AI-written text.

## Questions

1. Can the source read "Provided by Legislative and Intergovernmental Affairs" until a document with these numbers is in marin-data? (recommendation: Yes)
2. Should the slide show be a shared App Shell component (`[data-slides]`) from the start, instead of Pulse-only code? (recommendation: Yes)
3. Leave social preview images and Open Graph tags out of this MVP, keeping only the Share button? (recommendation: Yes)
4. Keep the Legislative Affairs file as a draft, off the live site, until the team signs off on the numbers? (recommendation: Yes)
