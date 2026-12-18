# Marin Pulse

Browse County departments, programs, places and people

Marin Pulse brings together what the County's apps know about Marin County: departments and divisions, districts, cities, communities and facilities, service areas and programs, projects, people, events and the news about each. Every page is generated from the County's shared data in [marin-data](https://github.com/marincountygov/marin-data).

## Structure

- `index.html`: the home page, with a search box and a card for each collection. The cards come from `home.json` (their order, titles, descriptions and icons), and each collection's index page uses its card's description as its lede; after changing it run `python3 vendor/marinos/build-home.py .`, never edit the cards in the page.
- `search.html`: the search results page. The shell's `<marin-search>` draws it and the box on the home page. `search-sources.json` names the list it searches: `data/search-index.json`, a copy from marin-data of every organization, program, place, service, person, project and event; never edit it, run `python3 ../marin-data/scripts/sync_copies.py .`
- `organization/`: County departments, divisions and other bodies, one page each, generated from schemaGov JSON-LD, with `data/` (copies from marin-data), `links.json`, and `page-data.js`
- `service-areas/`: the County's service areas, a page each listing its programs
- `programs/`: a page for each program. Both are written by `scripts/build-organization.js` from the same data
- `places/`: the County's places, a page each: supervisorial districts, cities and towns, unincorporated communities and facilities, plus the county
- `projects/`: the County's projects, a page each, built from the entries of marin-data's `projects/projects.json` marked `pulse` (the file is copied to `projects/data/`; a campaign or event series is left out). A project page has an Engage tab (its Engage Marin campaigns and their questions, from marin-data's `engage/campaigns.json`, copied to `engage/data/`) and the Mentions tab for the app the project names. Its `owner` in the data is the organization that runs it: the project page says Run by, and that organization's page has a Projects tab
- `wrapped/`: each team's Wrapped, its year in big numbers: a page of cards that also plays as a full-screen slide show (the shell's `[data-slides]`), and `index.html` with each one's first card. Built by `scripts/build-organization.js` from the files in `wrapped/data/`, copies of marin-data's `wrapped/`; never edit them, change the data in marin-data and run `python3 ../marin-data/scripts/sync_copies.py .`
- `people/`: for now a page for each person who holds a post (the supervisors), from marin-data's `people.jsonld`, `roles.jsonld` and `posts.jsonld`, with their Mentions tab
- `events/`: a page for each event in marin-data's `events.jsonld`, with its Mentions tab
- `scripts/`: the generator (`build-organization.js`) and its helpers
- `vendor/`: the installed MarinOS App Shell (`vendor/marinos/`) and its fonts and icons

The Personnel Management Regulations and the Engage Marin Playbook are in [Marin Docs](https://github.com/marincountygov/marin-docs). Marin Pulse and Marin Docs used to be one app; the old addresses under Marin Docs forward here.

## Build

```text
node scripts/build-organization.js ../marin-data/output
```

Never edit a generated page. Change the data in marin-data, or the generator, and build again.

## Organization

`organization/` is built from schemaGov JSON-LD, not written by hand. The data is `organization/data/organizations.jsonld` and `jurisdictions.jsonld`, copied from `marin-data/output/`, where the organization list is maintained (see `marin-data/FINDINGS.md`). Run `node scripts/build-organization.js ../marin-data/output` to copy new data in and rewrite `organization/index.html` and one page per organization. Edit the data, never the generated pages. Hierarchy comes only from each organization's `parentOrganization`.

An organization page opens on a Dashboard: a tight look at each of its other tabs (About, Divisions, Programs, Budget, People, Projects, Services, Engage, and the Mentions app), each with a link to its tab, named for the tab. A tab with another app's data (Mentions) shows its key numbers, then the latest records, then a link to the app with the app's icon ("Community Development Agency on Marin Mentions"). The tabs follow: About, then the tabs the organization has, then Data. On a page with tabs the page's action buttons sit below the tabs and follow the open tab: they copy and download that tab, files are named for it (`cda-programs.md`), and JSON and CSV are offered only on the tabs that have them; the Dashboard offers only Share, Bookmark and Print. Every page has the shell's action buttons (`<marin-actions>`: Copy, Download, Share, Bookmark, Print; tables and charts have Copy, Download and Expand), written by `scripts/page-actions.js` and drawn by the shell; `audit-actions.py` in `scripts/check.sh` lists any built by hand); the Dashboard is left out of what they copy. Where a page carries its data (an organization, a service area, the funds and the budget tables) Copy and Download also offer JSON: the page's JSON-LD record, exactly as the data has it (`organization/page-data.js`). Download also offers a CSV for each table a page holds (a department's programs and budget, the budget tables, the funds, the lists of organizations and service areas); the rows are written into the page and turned into a CSV with a byte-order mark by `organization/page-data.js`. Telephone numbers are `tel:` links; a number that is not a whole US number stays plain text.

The data also holds programs, people, posts and roles (`programs.jsonld`, `people.jsonld`, `posts.jsonld`, `roles.jsonld`), copied the same way. A body's page has a Programs tab for the programs it administers (with those of the bodies under it) a People tab for the seats it holds (each name links to the person's page), a Projects tab for the projects it runs, and a Services tab for the services it provides (`services.jsonld`). Service areas have their own section (`service-areas/`) and no pages under `organization/`; each lists its programs, and every program has a page under `programs/` that links to its agency. The Organization homepage lists the departments, offices and other bodies; divisions are listed on their department's page. Some missions in the data end with the department's address, phone, web address or the department head's name. The build leaves those off the page (`cleanMission` in `scripts/build-organization.js`); the data is not changed, and the fix belongs in the data's source.

## Places

`places/` is built by the same script from the jurisdictions and facilities in marin-data. A place page opens on a Dashboard, then About, then the tabs it has: Census, Places and Facilities (what the place contains, so the county lists every district, city, town and community), People (the supervisor of a district, from the post that represents it), Mentions and Data. A city, town or community shows the supervisorial district or districts it is in (marked partly when it is in more than one), and a district's Places tab lists its cities and towns, communities, areas and regions, from `geoWithin` and `geoOverlaps` in the data. Mentions reads the monitor that the place carries as `local:marin-mentions-monitor-id`. Marin Reach shows nowhere in Pulse for now: no page has a Reach tab or link, the generator has no Reach code, and `tests/test_generated.py` fails if either comes back. A page's name is the record's code, its `gs:local` identifier in marin-data (`san-rafael`, `marin-district-3`, `civic-center`, `marin-county`). The code belongs to no one app. Edit the data in marin-data, never the generated pages.

## Budget on organization pages

The Budget and Capital improvement plan pages are in [marin-budget](https://github.com/marincountygov/marin-budget). The Budget tab on organization, service area and program pages stays here. It reads the budget files in `../marin-data/output` (`budgets.jsonld`, `budget-lines.jsonld`, `source/budget-display.json`, `funds.jsonld` and `sources.json`) when `node scripts/build-organization.js` runs; it keeps no copy of them. To read another folder, run `node scripts/build-organization.js <folder with the files>` or set `MARIN_DATA_OUTPUT`. `scripts/budget-data.js` builds the tables. Every Budget tab shows only the latest budget, then a link to the same subject in Marin Budget: an organization its key numbers and its revenues and expenditures by type (linking to the agency's page), a service area its key numbers and its departments (linking to the service area), and a program its key numbers and its fund groups (linking to the agency that runs it). Links to other apps (Marin Budget, Marin Census, and the apps in `organization/links.json`, named by catalog id in `site`) take their addresses from the MarinOS catalog copy the App Shell ships (`vendor/marinos/sites.json`, read by `scripts/sites.js`). The pages built with them are listed in `marin.yml` (`platform.catalog-built`); build again after installing a new shell.

A place's Census tab shows what the place's page in Marin Census shows: one table for each topic (Measure, Estimate, Margin of error, Out of), every measure, in the order of `output/statistics/topics.json` (kept in marin-data, `statistics/topics.json`, and shared with Marin Census), then the source and a link to the place in Marin Census. The Dashboard shows three of the numbers (total population, median age and average household size, `CENSUS_DASH` in the generator) with a link to the tab, and the tab downloads as a CSV. The tables use the same markup and class names as Marin Census (`.place-topic`, `.table-scroll`, `.census-cell`); change both together. A value the Census does not give reads "Not available" with the reason from `statistics/omitted-values.json`. The numbers are read from `output/statistics/` in marin-data when the pages are built, for the places that have a Census area (the county, the cities and towns, and the Census-designated places). A district, an area, a region or a facility has none. A list of facts about a page (the About section) is a `dl.details`, the same as Marin Docs.

## Keeping in step with marin-data

The files in `organization/data/` are copies. `marin-data.lock` names the marin-data commit this app last used, and the Data sync workflow pushes a `data-sync` branch when marin-data changes. See marin-data's README.

## Home screen

The app can be added to a phone's, tablet's or computer's home screen, where it opens in its own window. After one visit with a connection, its pages open offline, and a notice says what needs a connection. It comes from the shared App Shell (`pwa:` in `marin.yml`).

## Security

Marin Pulse follows the [MarinOS security standard](https://github.com/marincountygov/marin-digital-standards/blob/main/security/standard.md). See [`SECURITY.md`](SECURITY.md) to report an issue, or the app's own `#security` section for a plain-language summary.


## Run locally

Serve this folder with any static web server, for example `python3 -m http.server 8000`, and open `http://localhost:8000/`.
