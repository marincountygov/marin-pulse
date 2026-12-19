#!/usr/bin/env node
// Builds the Organization collection from schemaGov JSON-LD.
//
//   node scripts/build-organization.js [source-dir] [--local]
//
// With a source-dir, the data files (organizations, jurisdictions, programs, people,
// posts, roles, facilities, services, events and sources) are copied into organization/data/ first. --local points
// the "Related" links at localhost (see organization/links.json); never commit a
// build made with it.
// Then the index and pages of each collection are written: organizations, service areas, programs,
// places, projects, people and events.
// Edit the data, never the generated pages.
// Hierarchy is read from parentOrganization only.

const fs = require('fs');
const path = require('path');
const budget = require('./budget-data');
const { site } = require('./sites');
const { actions, chartActions, jsonBlock } = require('./page-actions');
const { marinCards } = require('../vendor/marinos/card.js');
const { metaDescription, appDescription } = require('../vendor/marinos/description.js');
const APP_DESCRIPTION = appDescription(path.join(__dirname, '..'));

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'organization');
const DATA = path.join(OUT, 'data');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const src = argv.find((a) => !a.startsWith('--'));
const LOCAL = flag('--local');
if (src) {
  for (const f of ['organizations.jsonld', 'jurisdictions.jsonld', 'programs.jsonld', 'people.jsonld', 'posts.jsonld', 'roles.jsonld', 'facilities.jsonld', 'services.jsonld', 'events.jsonld', 'sources.json']) {
    fs.copyFileSync(path.join(src, f), path.join(DATA, f));
  }
}
// The names of the kinds of place are kept beside the organization files in marin-data (organizations/).
if (src) fs.copyFileSync(path.join(src, '..', 'organizations', 'place-kinds.json'), path.join(DATA, 'place-kinds.json'));
if (src) fs.copyFileSync(path.join(src, '..', 'projects', 'projects.json'), path.join(ROOT, 'projects', 'data', 'projects.json'));
if (src) budget.useData(src);
const budgetData = budget.load();
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'))['@graph'];
const links = JSON.parse(fs.readFileSync(path.join(OUT, 'links.json'), 'utf8'));
const readJson = (f) => (fs.existsSync(path.join(OUT, f)) ? JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')) : []);
const orgs = read('organizations.jsonld');
const jurisdictions = read('jurisdictions.jsonld');
const programs = read('programs.jsonld');
const people = read('people.jsonld');
const posts = read('posts.jsonld');
const roles = read('roles.jsonld');
const facilities = fs.existsSync(path.join(DATA, 'facilities.jsonld')) ? read('facilities.jsonld') : [];
const services = read('services.jsonld');
const events = read('events.jsonld');
const sources = JSON.parse(fs.readFileSync(path.join(DATA, 'sources.json'), 'utf8'));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slugOf = (id) => id.split(/[/:]/).pop();

const byId = new Map(orgs.map((o) => [o['@id'], o]));
const jurById = new Map(jurisdictions.map((j) => [j['@id'], j]));
const personById = new Map(people.map((p) => [p['@id'], p]));
const postById = new Map(posts.map((p) => [p['@id'], p]));
const slugs = new Set();
for (const o of orgs) {
  const s = slugOf(o['@id']);
  if (slugs.has(s)) throw new Error('Two organizations share the page name ' + s);
  slugs.add(s);
}
const county = orgs.find((o) => o.organizationClassification === 'government' && !o.parentOrganization);
const parentOf = (o) => (o.parentOrganization ? byId.get(o.parentOrganization['@id']) : null);
// Service areas, departments, divisions and other bodies are listed A to Z by name.
const byOrgName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });
const childrenOf = (o) => orgs.filter((c) => c.parentOrganization && c.parentOrganization['@id'] === o['@id']).sort(byOrgName);
const page = (o) => slugOf(o['@id']) + '.html';
// Service areas have their own section, and every program its own page. Paths are from the docs root.
const isArea = (o) => o.organizationClassification === 'serviceArea';
const areaSlug = (o) => slugOf(o['@id']).replace(/^service-area-/, '');
const urlOf = (o) => (isArea(o) ? `service-areas/${areaSlug(o)}.html` : `organization/${page(o)}`);
const programUrl = (p) => `programs/${slugOf(p['@id'])}.html`;
const rel = (from, url) => path.posix.relative(from, url);
const areaOf = (o) => { for (let x = o; x; x = parentOf(x)) if (isArea(x)) return x; return null; };
const descendantsOf = (o) => childrenOf(o).flatMap((c) => [c, ...descendantsOf(c)]);
const programsOf = (o) => {
  const ids = new Set([o, ...descendantsOf(o)].map((x) => x['@id']));
  const adminName = (p) => (byId.get([].concat(p.administeredBy || [])[0]['@id']) || {}).name || '';
  // A to Z by program name; programs that share a name (Administration) by the body that runs them.
  return programs.filter((p) => [].concat(p.administeredBy || []).some((a) => ids.has(a['@id'])))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || adminName(a).localeCompare(adminName(b), 'en', { sensitivity: 'base' }));
};
const addressLine = (a) => [a.streetAddress, a.addressLocality, [a.addressRegion, a.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const termLabel = (d) => { const m = /^P(\d+)Y$/.exec(d || ''); return m ? `${m[1]}-year term` : d || ''; };
const { cleanDescription, cleanMission, cleanText, fixLabel } = require('./clean-text');
const orgNames = orgs.flatMap((o) => [o.name, ...(o.alternateName || [])]);
// A list of cards, drawn by the shell. Cards with a description are one column; cards that are only a name (or a name and a
// figure) are three.
const cardList = (records, label, level = 3) => `<ul class="search-results-list${records.some((x) => x.text) ? '' : ' search-results-list--3'}" aria-label="${esc(label)}">${marinCards(records, { level })}</ul>`;
// A thing with no page of its own (a service) is an item in a plain list, not a card.
const plainList = (items) => `<ul class="org-dash__list">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

const TYPE_LABEL = {
  government: 'Government', legislature: 'Legislature', executive: 'Executive', department: 'Department',
  agency: 'Agency', committee: 'Committee', commission: 'Commission', court: 'Court', office: 'Office',
  enterprise: 'Enterprise', division: 'Division', bureau: 'Bureau', authority: 'Authority', serviceArea: 'Service area',
};
const LEVEL_LABEL = {
  supranational: 'Supranational', national: 'National', regional: 'Regional', subregional: 'Subregional',
  municipal: 'Municipal', submunicipal: 'Submunicipal', specialPurpose: 'Special purpose', indigenous: 'Indigenous',
};
const SCHEME_LABEL = {
  'local:marin-mentions-monitor-id': 'Monitor id (Marin Mentions)',
  'local:marin-budget-department-code': 'Department code (Budget)',
  'local:marin-service-area-id': 'Service area id',
  'gs:local': 'Local id',
};
// The identifiers on a Data tab. Marin Links is not shown in Pulse, so its ids are left out.
const idRows = (r) => (r.identifier || []).filter((i) => !/^local:marin-links-/.test(i.propertyID))
  .map((i) => `<tr><td>${esc(SCHEME_LABEL[i.propertyID] || i.propertyID)}</td><td><code>${esc(i.value)}</code></td><td><code>${esc(i.propertyID)}</code></td></tr>`).join('');
const typeLabel = (o) => TYPE_LABEL[o.organizationClassification] || o.organizationClassification;
const PLURAL_LABEL = {
  Government: 'Governments', Legislature: 'Legislatures', Executive: 'Executives', Department: 'Departments',
  Agency: 'Agencies', Committee: 'Committees', Commission: 'Commissions', Court: 'Courts', Office: 'Offices',
  Enterprise: 'Enterprises', Division: 'Divisions', Bureau: 'Bureaus', Authority: 'Authorities', 'Service area': 'Service areas',
};
// The heading over a list of child bodies comes from their own classification: when every child is the
// same kind (all divisions) it names that kind; when they are mixed it stays generic.
const childHeading = (kids) => {
  const kinds = [...new Set(kids.map((k) => k.organizationClassification))];
  return kinds.length === 1 ? PLURAL_LABEL[typeLabel(kids[0])] || 'Sub-agencies' : 'Sub-agencies';
};

const { ICON_APP, ICON_BUILDING, WRAPPED_ICONS } = require('./icons');
const FAVICON = "<link rel=\"icon\" type=\"image/svg+xml\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='10' fill='%23000'/%3E%3Cg fill='none' stroke='%23e5b53b' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round' transform='translate(9,9) scale(1.25)'%3E" + ICON_BUILDING.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'") + "%3C/g%3E%3C/svg%3E\">";

// The description of each collection, the same words as its card on the home page (home.json). An index page uses it as its
// lede and its meta description; `link` makes the word County a link to the County's own page.
const homeCards = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'home.json'), 'utf8')).cards.map((c) => [c.id, c]));
const describe = (id) => { const c = homeCards.get(id); if (!c) throw new Error(`home.json has no card ${id}`); return c.description; };
// A lede is the home card's description as plain text, never with a link in it.
const lede = (id) => `<p class="lede">${esc(describe(id))}</p>`;

// A link to another app: the shared box with that app's icon, "{subject} on {app name}" (marin-ui, "Link to another app").
const outLink = (href, icon, text) => `<p><a class="app-out-link" href="${esc(href)}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${esc(text)}</span></a></p>`;
function shell(title, description, body) {
  // A page is one folder below the app's root: data-app-root points the app name at the home page. The page's own title is its one h1.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Marin Pulse</title>${FAVICON}<meta name="description" content="${esc(description)}"><link rel="stylesheet" href="styles.css"></head><body data-app-id="marin-pulse" data-app-root="../"><a class="skip-link" href="#main">Skip to main content</a><marin-os-banner></marin-os-banner><marin-app-header app-name="Marin Pulse" app-description="${esc(APP_DESCRIPTION)}" title-heading="false"><template data-icon><svg viewBox="0 0 24 24">${ICON_APP}</svg></template></marin-app-header><main id="main" class="page" tabindex="-1">${body}</main><marin-app-footer app-name="Marin Pulse" app-url="../"></marin-app-footer><script src="../vendor/marinos/marinos.js" defer></script></body></html>\n`;
}

const orgCard = (o, from = 'organization') => ({ id: slugOf(o['@id']), name: o.name, href: rel(from, urlOf(o)) });

const groupHeading = (kind) => (kind === 'legislature' ? 'Legislature' : PLURAL_LABEL[TYPE_LABEL[kind]]);

function indexPage() {
  // Grouped by each body's own classification, in the order of the OrganizationClassification code list.
  // Service areas have their own section. Divisions are listed on their department's page.
  const listed = orgs.filter((o) => o !== county && o.organizationClassification !== 'division').sort(byOrgName);
  const order = Object.keys(TYPE_LABEL).filter((kind) => !['government', 'division', 'serviceArea'].includes(kind));
  const groups = order
    .map((kind) => [kind, listed.filter((o) => o.organizationClassification === kind)])
    .filter(([, members]) => members.length);
  const csvs = [{ id: 'table', label: 'organizations', rows: [['Name', 'Type', 'Part of', 'Website', 'Telephone'], ...groups.flatMap(([, members]) => members.map((o) => { const par = parentOf(o); return [o.name, typeLabel(o), par && par !== county ? par.name : '', o.url || '', o.telephone || '']; }))] }];
  const body = `<section class="hero"><h1>Organization</h1>${lede('organization')}${actions('organization', '#main', false, csvs)}</section>` +
    groups.map(([kind, members]) => `<h2>${esc(groupHeading(kind))}</h2>${cardList(members.map((o) => orgCard(o)), groupHeading(kind))}`).join('') + jsonBlock(null, './page-data.js', csvs);
  return shell('Organization', describe('organization'), body);
}

// A phone number is a link a phone can dial. US numbers get +1 and keep their own digits.
const telHref = (n) => { const d = String(n).replace(/\D/g, ''); return d.length === 10 ? 'tel:+1' + d : d.length === 11 && d[0] === '1' ? 'tel:+' + d : null; };
// A number that is not a whole US number stays plain text rather than dialling the wrong place.
const telLink = (n) => (telHref(n) ? `<a href="${telHref(n)}">${esc(n)}</a>` : esc(n));
// The Engage Marin campaigns of a project or an organization, with their questions (marin-data engage/campaigns.json).
const engageCampaigns = JSON.parse(fs.readFileSync(path.join(ROOT, 'engage', 'data', 'campaigns.json'), 'utf8')).campaigns;
const engageFor = (key, id) => engageCampaigns.filter((c) => c[key] === id).sort((a, b) => a.name.localeCompare(b.name));
const engageTab = (list) => (list.length
  ? `<section class="section" id="engage" data-tab-section="engage" aria-labelledby="engage-heading" hidden><h2 id="engage-heading">Engage</h2>` +
    list.map((c) => `<h3><a href="${esc(c.url)}">${esc(c.name)}</a></h3>${cardList(c.questions.map((q) => ({ id: q.url, name: q.text, href: q.url })), c.name, 4)}`).join('') + '</section>'
  : '');
const engageDash = (list) => dashSection('engage', 'Engage', list.map((c) => ({ id: c.url, name: c.name, href: c.url })));

const row = (label, html) => `<dt>${esc(label)}</dt><dd>${html}</dd>`;

// The links to other apps (organization/links.json). A record that is not an organization (a place, a project, a person,
// an event) passes `own` = { monitor }: it is watched by that monitor in Mentions and has no other app tab.
// A link is written only when the record has the value that app filters on, so no page carries a link that finds nothing.
function relatedLinks(o, own) {
  const out = [];
  for (let app of links.apps) {
    let value;
    if (own) {
      if (app.id === 'mentions') { value = own.monitor; app = { ...app, includeChildren: false }; }
    } else if (app.value === 'name') value = o.name;
    else {
      const scheme = app.value.replace(/^identifier:/, '');
      const found = (o.identifier || []).find((i) => i.propertyID === scheme);
      value = found && found.value;
    }
    if (!value) continue;
    if (app.onlyValuesMatching && !new RegExp(app.onlyValuesMatching).test(value)) continue;
    if (app.onlyValuesIn && !readJson(app.onlyValuesIn).includes(value)) continue;
    const root = LOCAL ? app.local : site(app.site);
    const hrefFor = (cfg) => root + (cfg && cfg.useParam === false && !cfg.query ? '' : '?' + new URLSearchParams({ ...((cfg && cfg.query) || {}), ...(cfg && cfg.useParam === false ? {} : { [app.param]: (app.includeChildren ? values : [value]).join(',') }) }).toString());
    // An app that includes divisions (Mentions) also reads the files of the bodies under this one.
    const values = [value];
    if (app.includeChildren) {
      const scheme = app.value.replace(/^identifier:/, '');
      const walk = (x) => childrenOf(x).forEach((k) => { const f = (k.identifier || []).find((i) => i.propertyID === scheme); if (f && !values.includes(f.value)) values.push(f.value); walk(k); });
      walk(o);
    }
    out.push({ app, root, value, values, text: app.linkText ? app.linkText.replace('{name}', o.name) : `${o.name} on ${app.appName}`, icon: app.icon, home: { id: app.id, label: app.appName, cfg: app.home, href: hrefFor(app.home) }, stats: app.stats ? { cfg: app.stats } : null });
  }
  return out;
}

// A short list on a Dashboard: cards three to a row, with only whole rows shown, and a link to the tab.
const dashShown = (n) => (n <= 3 ? n : Math.min(6, n - (n % 3)));
const dashCards = (records, label) => cardList(records.slice(0, dashShown(records.length)).map(({ id, name, href }) => ({ id, name, href })), label);
const dashBox = (id, label, content) => `<section class="org-dash" aria-labelledby="dash-${esc(id)}"><h2 id="dash-${esc(id)}">${esc(label)}</h2>${content}</section>`;
const dashSection = (id, label, records) => (records.length ? dashBox(id, label, dashCards(records, label) + more(id, label)) : '');
// A program card is its name (a link to its page) and its description.
const programCard = (p, from) => ({ id: slugOf(p['@id']), name: p.name, href: rel(from, programUrl(p)), text: p.description ? cleanText(p.description) : '' });
const programsDash = (list, from) => dashSection('programs', 'Programs', list.map((p) => programCard(p, from)));

// The file an app's data is read from: one for each value (an agency and its divisions), separated by spaces.
const srcOf = (r, base, src) => (r.values || [r.value]).map((v) => base + src.replace('{value}', encodeURIComponent(v))).join(' ');

// The tabs and Dashboard sections for the apps (organization/links.json) that a record has.
const toAttrs = (pairs) => pairs.filter(([, v]) => v != null).map(([k, v]) => `${k}="${esc(typeof v === 'string' ? v : JSON.stringify(v))}"`).join(' ');
// Where a part of a tab reads its data from: its own address, or the tab's.
const sourceOf = (r, stats, part) => {
  const src = part.src || stats.src;
  const base = part.dataBase || stats.dataBase || r.root;
  return srcOf(r, base, src);
};
const dataAttrs = (r, stats, part) => [['data-app-name', r.app.appName], ['data-src', sourceOf(r, stats, part)], ['data-records', part.records || stats.records],
  ['data-match', part.match || stats.match], ['data-value', (part.match || stats.match) ? r.value : null],
  ['data-exclude', part.exclude || stats.exclude], ['data-unique', part.unique || stats.unique], ['data-hidden-path', part.hiddenPath || stats.hiddenPath], ['data-hidden-text', part.hiddenText || stats.hiddenText]];
// A chart drawn from another app's records, with its own Copy, Download and Fullscreen (the shell puts them under its heading).
const chartAttrs = (chart) => [['data-chart-title', chart.title], ['data-kind', chart.kind], ['data-date', chart.date], ['data-bucket', chart.bucket], ['data-group', chart.group], ['data-sum', chart.sum], ['data-top', chart.top]];
const recordChart = (id, attrs) => `<div class="chart-block">${chartActions(id)}<div data-chart ${toAttrs(attrs)}></div></div>`;
// What one part of an app's tab shows: its records, or its numbers and charts.
const tabBody = (tab) => {
  const { r } = tab;
  const c = tab.cfg;
  if (!c) return '';
  if (c.kind === 'records') {
    const attrs = toAttrs([['data-app-name', r.app.appName], ['data-noun', c.noun], ['data-src', srcOf(r, c.dataBase || r.root, c.src)], ['data-records', c.records],
      ['data-exclude', c.exclude], ['data-unique', c.unique], ['data-empty-text', c.emptyText], ['data-columns', c.columns], ['data-hidden-path', c.hiddenPath], ['data-hidden-text', c.hiddenText],
      ['data-match', c.match], ['data-value', c.match ? r.value : null], ['data-title', c.title], ['data-link', c.link], ['data-link-template', c.linkTemplate && r.root + c.linkTemplate], ['data-meta', c.meta], ['data-text', c.text], ['data-sort', c.sort], ['data-timeframe', c.timeframe],
      ['data-group', c.group], ['data-group-link', c.groupLink && r.root + c.groupLink], ['data-group-date', c.groupDate], ['data-group-noun', c.groupNoun]]);
    return `<div data-record-list ${attrs}></div>`;
  }
  // The numbers, then the charts, as the app lays them out.
  const parts = [];
  if (c.kpis) {
    const k = c.kpis;
    const attrs = toAttrs([...dataAttrs(r, c, k), ['data-compute', k.compute], ['data-fields', k.fields]]);
    parts.push(`<div data-key-numbers ${attrs}></div>`);
  }
  if (c.charts && c.charts.length) {
    const cards = c.charts.map((chart, i) => recordChart(`${r.home.id}-chart-${i + 1}`, [...dataAttrs(r, c, chart), ...chartAttrs(chart), ['data-empty-text', c.emptyText]])).join('');
    parts.push(`<div class="mm-stats-grid">${cards}</div>`);
  }
  return parts.join('');
};
// One tab per app: its numbers and charts, then its latest records, then the link to the app.
const appTabSections = (related) => related.map((r) => {
  const id = r.home.id;
  const c = r.home.cfg;
  const latest = c && c.kind === 'records' ? `<h3 id="${esc(id)}-latest">Latest ${esc(c.noun)}</h3>${tabBody({ ...r.home, r })}` : '';
  return `<section class="section" id="${esc(id)}" data-tab-section="${esc(id)}" aria-labelledby="${esc(id)}-heading" hidden><h2 id="${esc(id)}-heading">${esc(r.home.label)}</h2>` +
    (r.stats ? tabBody({ ...r.stats, r }) : '') + latest + outLink(r.home.href, r.icon, r.text) + '</section>';
}).join('');

const more = (id, label) => `<p class="org-dash__more"><a href="#${esc(id)}">${esc(label)}</a></p>`;
// The Dashboard sections for the same apps: a look at each, with a link to its tab.
function appDashParts(related) {
  const dashParts = [];
  for (const r of related) {
    const c = r.home.cfg;
    const id = r.home.id;
    let inner;
    if (c && c.kind === 'records') {
      const attrs = toAttrs([['data-app-name', r.app.appName], ['data-noun', c.noun], ['data-src', srcOf(r, c.dataBase || r.root, c.src)], ['data-records', c.records],
        ['data-exclude', c.exclude], ['data-unique', c.unique], ['data-empty-text', c.emptyText], ['data-hidden-path', c.hiddenPath], ['data-hidden-text', c.hiddenText], ['data-limit', c.columns ? String(c.columns) : '3'], ['data-columns', c.columns],
        ['data-match', c.match], ['data-value', c.match ? r.value : null], ['data-title', c.title], ['data-link', c.link], ['data-link-template', c.linkTemplate && r.root + c.linkTemplate], ['data-meta', c.meta], ['data-text', c.text], ['data-sort', c.sort], ['data-timeframe', c.timeframe],
        ['data-group', c.group], ['data-group-link', c.groupLink && r.root + c.groupLink], ['data-group-date', c.groupDate], ['data-group-noun', c.groupNoun]]);
      inner = `<div data-record-list ${attrs}></div>`;
    } else inner = `<p><a href="${esc(r.home.href)}">${esc(r.text)}</a></p>`;
    // The first chart of the app's Stats sits above its records; hidden when there is nothing to draw.
    const sc = r.stats && r.stats.cfg;
    const lead = sc && sc.charts && sc.charts.length ? `<div class="mm-stats-grid">${recordChart(`dash-${id}-chart`, [...dataAttrs(r, sc, sc.charts[0]), ...chartAttrs(sc.charts[0]), ['data-hide-empty', '']])}</div>` : '';
    dashParts.push(`<section class="org-dash" aria-labelledby="dash-${esc(id)}"><h2 id="dash-${esc(id)}">${esc(r.home.label)}</h2>${lead}${inner}${more(id, r.home.label)}</section>`);
  }
  return dashParts;
}

// The agency's page in Marin Budget: its own budget code's page, or the nearest body above it that has one.
const BUDGET_ICON = '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>';
function budgetLink(o) {
  let code = null;
  for (let x = o; x && !code; x = parentOf(x)) code = identOf(x, 'local:marin-budget-department-code');
  return outLink(code ? `${budget.BUDGET_SITE}budget/accounting/departments/${code}.html` : `${budget.BUDGET_SITE}budget/departments.html`, BUDGET_ICON, `${o.name} on Marin Budget`);
}

function orgPage(o) {
  const parent = parentOf(o);
  const kids = childrenOf(o);
  const area = o.areaServed && jurById.get(o.areaServed['@id']);
  // A built line, for a page whose data has no description that fits ("Descriptions", marin-digital-standards).
  const desc = !parent ? `${o.name}, the government of Marin County.` : parent === county ? `${o.name}, a Marin County ${typeLabel(o).toLowerCase()}.` : `${o.name}, a ${typeLabel(o).toLowerCase()} of ${parent.name}.`;

  const overview = [row('Type', esc(typeLabel(o)))];
  if (o.governmentLevel) overview.push(row('Government level', esc(LEVEL_LABEL[o.governmentLevel] || o.governmentLevel)));
  if (parent) overview.push(row(isArea(parent) ? 'Service area' : 'Part of', `<a href="${rel('organization', urlOf(parent))}">${esc(parent.name)}</a>`));
  if (area) { const ap = placeById.get(area['@id']); overview.push(row('Area served', ap ? `<a href="${rel('organization', placeUrl(ap))}">${esc(area.name)}</a>` : esc(area.name))); }
  if (o.url) overview.push(row('Website', `<a href="${esc(o.url)}">${esc(o.url)}</a>`));
  if (o.telephone) overview.push(row('Telephone', telLink(o.telephone)));
  if (o.address) overview.push(row('Address', esc(addressLine(o.address))));
  const budgetCode = (o.identifier || []).find((i) => i.propertyID === 'local:marin-budget-department-code');
  if (budgetCode) overview.push(row('Budget code', `<code>${esc(budgetCode.value)}</code>`));
  if (o.alternateName) overview.push(row('Also known as', o.alternateName.map(esc).join(', ')));
  if (o.description) overview.push(row('Description', esc(cleanDescription(o.description))));
  if (o.mission) overview.push(row('Mission', esc(cleanMission(o.mission))));

  // The bodies under this one get a tab of their own, named from their classification (Divisions).
  const subHeading = kids.length ? childHeading(kids) : '';
  const subId = slugOf(subHeading || 'x').toLowerCase();
  const subTab = kids.length
    ? `<section class="section" id="${subId}" data-tab-section="${subId}" aria-labelledby="${subId}-heading" hidden><h2 id="${subId}-heading">${esc(subHeading)}</h2>${cardList(kids.map((k) => orgCard(k)), subHeading)}</section>`
    : '';
  const related = relatedLinks(o);
  const ids = idRows(o);
  const record = [row('Record id', `<code>${esc(o['@id'])}</code>`), row('Record type', `<code>${esc(o['@type'])}</code>`)];
  if (parent) record.push(row('Parent record id', `<code>${esc(parent['@id'])}</code>`));
  if (area) record.push(row('Area served record id', `<code>${esc(area['@id'])}</code>`));

  // Programs this body administers, with those of the bodies under it.
  const ownPrograms = programsOf(o);
  const programsTab = ownPrograms.length
    ? `<section class="section" id="programs" data-tab-section="programs" aria-labelledby="programs-heading" hidden><h2 id="programs-heading">Programs</h2>${cardList(ownPrograms.map((p) => programCard(p, 'organization')), 'Programs')}</section>`
    : '';
  // The people who hold seats in this body.
  const seats = roles.filter((r) => r.memberOf && r.memberOf['@id'] === o['@id']);
  const peopleTab = seats.length
    ? `<section class="section" id="people" data-tab-section="people" aria-labelledby="people-heading" hidden><h2 id="people-heading">People</h2>${cardList(seats.map((r) => {
        const post = r.post && postById.get(r.post['@id']);
        const place = post && post.representsJurisdiction && jurById.get(post.representsJurisdiction['@id']);
        return seatCard(r, 'organization', [r.roleName, place && place.name, post && termLabel(post.termDuration)]);
      }), 'People')}</section>`
    : '';
  // The budget book's figures for this body, when it has any.
  // The County itself has no tab until the book's countywide tables are read.
  const budgetTab = o.organizationClassification === 'government' ? '' : budget.organizationBudget(budgetData, o, parent, budgetLink(o));
  // The projects this body runs (their owner in marin-data) and the services it provides.
  const ownProjects = projects.filter((x) => x.owner === o['@id']);
  const projectsTab = ownProjects.length
    ? `<section class="section" id="projects" data-tab-section="projects" aria-labelledby="projects-heading" hidden><h2 id="projects-heading">${esc(kindLabel('project', true))}</h2>${cardList(ownProjects.map((x) => projectCard(x, 'organization')), kindLabel('project', true))}</section>`
    : '';
  const ownServices = servicesOf(o);
  const servicesTab = ownServices.length
    ? `<section class="section" id="services" data-tab-section="services" aria-labelledby="services-heading" hidden><h2 id="services-heading">${esc(kindLabel('service', true))}</h2>${plainList(ownServices.map((x) => esc(x.name) + (x.alternateName && x.alternateName.length ? esc(`, also known as ${x.alternateName.join(', ')}`) : '')))}</section>`
    : '';
  const engage = engageFor('organization', slugOf(o['@id']));
  const dataTabs = [subTab && [subId, subHeading], ownPrograms.length && ['programs', 'Programs'], budgetTab && ['budget', 'Budget'], seats.length && ['people', 'People'], ownProjects.length && ['projects', kindLabel('project', true)], ownServices.length && ['services', kindLabel('service', true)], engage.length && ['engage', 'Engage']].filter(Boolean);

  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${dataTabs.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}${related.map((r) => `<a href="#${esc(r.home.id)}">${esc(r.home.label)}</a>`).join('')}<a href="#data">Data</a></nav>`;
  const tabSections = appTabSections(related);
  // Dashboard: a tight look at each of the other tabs, each with a link to the tab for more.
  // A card links to its tab for more; the Mentions card links out to Marin Mentions, on the past 60 days.
  const SHOWN = 5;
  const dashParts = [];
  if (budgetTab) dashParts.push(`<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2>${budget.organizationKpis(budgetData, o, parent)}${budget.organizationTypeChart(budgetData, o)}${more('budget', 'Budget')}</section>`);
  if (seats.length) dashParts.push(`<section class="org-dash" aria-labelledby="dash-people"><h2 id="dash-people">People</h2>${plainList(seats.slice(0, SHOWN).map((r) => { const person = personById.get(r.member['@id']); return person ? `<a href="${rel('organization', personUrl(person))}">${esc(person.name)}</a>, ${esc(r.roleName)}` : esc(r.roleName); }))}${more('people', 'People')}</section>`);
  dashParts.push(...appDashParts(related));
  dashParts.push(engageDash(engage));
  dashParts.push(dashSection('projects', kindLabel('project', true), ownProjects.map((x) => projectCard(x, 'organization'))));
  if (ownServices.length) dashParts.push(dashBox('services', kindLabel('service', true), plainList(ownServices.slice(0, SHOWN).map((x) => esc(x.name))) + more('services', kindLabel('service', true))));
  // Divisions and Programs come last, below the apps' records.
  dashParts.push(dashSection(subId, subHeading, kids.map((k) => orgCard(k))));
  dashParts.push(programsDash(ownPrograms, 'organization'));
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${dashParts.join('')}</div></div>`;
  // A CSV for each table the page holds: its programs, and its budget figures.
  const csvs = [];
  if (ownPrograms.length) csvs.push({ id: 'programs', label: 'programs', rows: [['Program', 'Administered by', 'Description'], ...ownPrograms.map((p) => { const by = byId.get([].concat(p.administeredBy)[0]['@id']); return [p.name, by ? by.name : '', p.description ? cleanText(p.description) : '']; })] });
  if (budgetTab && o.organizationClassification !== 'government') csvs.push(...budget.organizationCsvs(budgetData, o));
  // Copy, Link and Download follow the open tab: they act on it and show only what it has.
  const tabIds = ['about', subTab && subId, ownPrograms.length && 'programs', budgetTab && 'budget', seats.length && 'people', ownProjects.length && 'projects', ownServices.length && 'services', engage.length && 'engage', ...related.map((r) => r.home.id), 'data'].filter(Boolean);
  const jsonTabs = ['about', 'data', subTab && subId, ownPrograms.length && 'programs', budgetTab && 'budget', ownServices.length && 'services'].filter(Boolean);
  csvs.forEach((c) => { c.tab = c.id === 'programs' ? 'programs' : 'budget'; });
  const head = `<article class="content"><h1 class="doc-title">${esc(o.name)}</h1>${tabNav}${actions(slugOf(o['@id']), 'article.content', true, csvs, { content: tabIds, json: jsonTabs })}`;
  const body = head + dashboard +
    '<div id="about" data-tab-section="about" hidden>' +
    `<section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${overview.join('')}</dl></section>` +
    '</div>' + subTab + programsTab + budgetTab + peopleTab + projectsTab + servicesTab + engageTab(engage) + tabSections +
    '<div id="data" data-tab-section="data" hidden>' +
    `<section class="section" aria-labelledby="identifiers"><h2 id="identifiers">Identifiers</h2><table><thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Scheme</th></tr></thead><tbody>${ids}</tbody></table></section>` +
    `<section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${record.join('')}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="./data/organizations.jsonld">Organization data (JSON-LD)</a></li>${ownPrograms.length ? '<li><a href="./data/programs.jsonld">Program data (JSON-LD)</a></li>' : ''}${seats.length ? '<li><a href="./data/roles.jsonld">Role data (JSON-LD)</a>, <a href="./data/posts.jsonld">posts</a> and <a href="./data/people.jsonld">people</a></li>' : ''}${ownProjects.length ? '<li><a href="../projects/data/projects.json">Projects data (JSON)</a></li>' : ''}${ownServices.length ? '<li><a href="./data/services.jsonld">Service data (JSON-LD)</a></li>' : ''}</ul>${sources.budgetBook ? `<p>Descriptions, missions, programs and contacts come from the ${esc(sources.budgetBook.title)}.</p>` : ''}</section>` +
    jsonBlock({ about: [o], data: [o], ...(subTab ? { [subId]: kids } : {}), programs: ownPrograms, services: ownServices, budget: budget.linesFor(budgetData, o['@id']) }, './page-data.js', csvs) + '</div>' + '</article>';

  return shell(o.name, metaDescription(o.description ? cleanDescription(o.description) : '', desc), body);
}

// ---- Service areas: a page for each, listing its programs ----
const areas = orgs.filter(isArea).sort(byOrgName);

function serviceAreasIndex() {
  const cards = areas.map((a) => ({ id: areaSlug(a), name: a.name, href: `./${areaSlug(a)}.html`, figures: [['Programs', String(programsOf(a).length)]] }));
  const csvs = [{ id: 'table', label: 'service areas', rows: [['Service area', 'Programs'], ...areas.map((a) => [a.name, programsOf(a).length])] }];
  return shell('Service areas', describe('service-areas'),
    `<section class="hero"><h1>Service areas</h1>${lede('service-areas')}${actions('service-areas', '#main', false, csvs)}</section>${cardList(cards, 'Service areas', 2)}` + jsonBlock(null, '../organization/page-data.js', csvs));
}

function serviceAreaPage(a) {
  const own = programsOf(a);
  // Its budget: the departments in the latest budget, from the budget book.
  const b = budgetData ? budget.areaBudget(budgetData, a, { orgById: byId, orgHref: (o) => rel('service-areas', urlOf(o)) }) : null;
  const csvs = [{ id: 'table', label: 'programs', rows: [['Program', 'Administered by', 'Description'], ...own.map((p) => { const by = byId.get([].concat(p.administeredBy)[0]['@id']); return [p.name, by ? by.name : '', p.description ? cleanText(p.description) : '']; })] }];
  csvs[0].tab = 'programs';
  if (b) csvs[0].id = 'programs', csvs.push({ id: 'budget', label: 'budget', rows: [['Service area', 'Department or division', `Expenditures ${b.year}`, `Revenues ${b.year}`, 'FTE'], ...b.csvRows], tab: 'budget' });
  const budgetTab = b
    ? `<section class="section" id="budget" data-tab-section="budget" aria-labelledby="budget-heading" hidden><h2 id="budget-heading">Budget</h2>` +
      `<div class="mm-stats-kpis">${budget.kpi('Expenditures, FY 2026-27', budget.millions(budget.val(b.total)))}${b.ad ? budget.kpi('Full-time equivalent staff', budget.fteText(b.ad.sa.fte_fy2026_27)) : ''}</div>` +
      `<h3 id="budget-departments">Departments</h3>${b.chart}${b.table}` +
      outLink(`${budget.BUDGET_SITE}budget/service-areas.html#${areaSlug(a)}`, BUDGET_ICON, `${a.name} on Marin Budget`) + '</section>'
    : '';
  // About: what the record says, and the departments in it.
  const kids = childrenOf(a);
  const aboutFacts = [row('Type', esc(typeLabel(a)))];
  if (parentOf(a)) aboutFacts.push(row('Part of', `<a href="${rel('service-areas', urlOf(parentOf(a)))}">${esc(parentOf(a).name)}</a>`));
  const where = a.areaServed && jurById.get(a.areaServed['@id']);
  if (where) aboutFacts.push(row('Area served', esc(where.name)));
  if (a.description) aboutFacts.push(row('Description', esc(cleanDescription(a.description))));
  if (a.mission) aboutFacts.push(row('Mission', esc(cleanMission(a.mission))));
  if (kids.length) aboutFacts.push(row('Departments', `<ul class="org-dash__list">${kids.map((k) => `<li><a href="${rel('service-areas', urlOf(k))}">${esc(k.name)}</a></li>`).join('')}</ul>`));
  const aboutTab = `<div id="about" data-tab-section="about" hidden><section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${aboutFacts.join('')}</dl></section></div>`;
  // Dashboard: a tight look at the other tabs, each with a link. With no budget it shows About.
  const areaPrograms = programsDash(own, 'service-areas');
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">` + (b
    ? `<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2><div class="mm-stats-kpis">${budget.kpi('Expenditures, FY 2026-27', budget.millions(budget.val(b.total)))}${b.ad ? budget.kpi('Full-time equivalent staff', budget.fteText(b.ad.sa.fte_fy2026_27)) : ''}</div>${b.dashChart}<p class="org-dash__more"><a href="#budget">Budget</a></p></section>`
    : `<section class="org-dash" aria-labelledby="dash-about"><h2 id="dash-about">About</h2><dl class="details">${aboutFacts.join('')}</dl><p class="org-dash__more"><a href="#about">About</a></p></section>`) + areaPrograms + `</div></div>`;
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a><a href="#programs">Programs</a>${b ? '<a href="#budget">Budget</a>' : ''}<a href="#data">Data</a></nav>`;
  const body = `<article class="content"><h1 class="doc-title">${esc(a.name)}</h1>${tabNav}${actions('service-area-' + areaSlug(a), 'article.content', true, csvs, { content: ['about', 'programs', b ? 'budget' : '', 'data'].filter(Boolean), json: ['about', 'programs', b ? 'budget' : '', 'data'].filter(Boolean) })}` +
    dashboard + aboutTab +
    `<section class="section" id="programs" data-tab-section="programs" aria-labelledby="programs-heading" hidden><h2 id="programs-heading">Programs</h2>${cardList(own.map((p) => programCard(p, 'service-areas')), 'Programs')}</section>` +
    budgetTab +
    `<div id="data" data-tab-section="data" hidden><section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${row('Record id', `<code>${esc(a['@id'])}</code>`)}${row('Record type', `<code>${esc(a['@type'])}</code>`)}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="../organization/data/organizations.jsonld">Organization data (JSON-LD)</a></li><li><a href="../organization/data/programs.jsonld">Program data (JSON-LD)</a></li>${b ? `<li><a href="${budget.BUDGET_SITE}budget/data/budget-lines.jsonld">Budget lines (JSON-LD)</a></li>` : ''}</ul>${sources.budgetBook ? `<p class="app-help-text">Descriptions and programs come from the ${esc(sources.budgetBook.title)}.</p>` : ''}</section></div>` +
    jsonBlock({ about: [a, ...kids], programs: own, budget: b ? budget.linesFor(budgetData, a['@id']) : [], data: [a] }, '../organization/page-data.js', csvs) + '</article>';
  return shell(a.name, `${a.name}, a Marin County service area.`, body);
}

// ---- Programs: a page for each ----
function programPage(p) {
  const by = [].concat(p.administeredBy).map((x) => byId.get(x['@id'])).filter(Boolean);
  const area = by.length && areaOf(by[0]);
  const where = p.areaServed && jurById.get(p.areaServed['@id']);
  const facts = [row('Administered by', by.map((x) => `<a href="${rel('programs', urlOf(x))}">${esc(x.name)}</a>`).join(', '))];
  if (area) facts.push(row('Service area', `<a href="${rel('programs', urlOf(area))}">${esc(area.name)}</a>`));
  if (where) facts.push(row('Area served', esc(where.name)));
  const record = [row('Record id', `<code>${esc(p['@id'])}</code>`), row('Record type', `<code>${esc(p['@type'])}</code>`)];
  if (p.programClassification) record.push(row('Classification', esc(fixLabel(typeof p.programClassification === 'string' ? p.programClassification : p.programClassification['@id'], orgNames))));
  const budgetTab = budget.programBudget(budgetData, p, p.name, (id) => { const f = budgetData && budgetData.fundById.get(id); return f ? `${budget.BUDGET_SITE}budget/funds/${budget.fundSlug(f)}.html` : null; }, by.length ? budgetLink(by[0]) : '');
  const kpis = budget.programKpis(budgetData, p);
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${budgetTab ? '<a href="#budget">Budget</a>' : ''}<a href="#data">Data</a></nav>`;
  // The Dashboard is a tight look at the other tabs, each with a link to the tab. A program with no figures in the book has only About.
  const dashboard = `<div id="dashboard" data-tab-section="dashboard"><div class="org-dashboard">` + (kpis
    ? `<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2>${kpis}${budget.charts(budget.programChart(budgetData, p, 'dash-chart-groups'))}<p class="org-dash__more"><a href="#budget">Budget</a></p></section>`
    : `<section class="org-dash" aria-labelledby="dash-about"><h2 id="dash-about">About</h2><dl class="details">${facts.join('')}</dl><p class="org-dash__more"><a href="#about">About</a></p></section>`) + `</div></div>`;
  const rowsCsv = budgetTab ? budget.programCsv(budgetData, p) : null;
  const csvs = rowsCsv ? [{ id: 'table', label: 'budget', rows: rowsCsv, tab: 'budget' }] : [];
  const tabs = ['about', budgetTab && 'budget', 'data'].filter(Boolean);
  const body = `<article class="content"><h1 class="doc-title">${esc(p.name)}</h1>${tabNav}${actions(slugOf(p['@id']), 'article.content', true, csvs, { content: tabs, json: tabs })}` + dashboard +
    `<div id="about" data-tab-section="about" hidden><section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${facts.join('')}${p.description ? row('Description', esc(cleanText(p.description))) : ''}</dl></section></div>` +
    budgetTab +
    `<div id="data" data-tab-section="data" hidden><section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${record.join('')}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="../organization/data/programs.jsonld">Program data (JSON-LD)</a></li>${budgetTab ? `<li><a href="${budget.BUDGET_SITE}budget/data/budget-lines.jsonld">Budget lines (JSON-LD)</a></li>` : ''}</ul>${sources.budgetBook ? `<p class="app-help-text">Descriptions and programs come from the ${esc(sources.budgetBook.title)}.</p>` : ''}</section></div>` +
    jsonBlock({ about: [p], data: [p], budget: budgetTab ? (budgetData.byProgram.get(p['@id']) || []) : [] }, '../organization/page-data.js', csvs) + '</article>';
  return shell(p.name, metaDescription(p.description ? cleanText(p.description) : '', `${p.name}, a Marin County program.`), body);
}

// ---- Census: the numbers for a place, from the statistics in marin-data ----
// American Community Survey 5-year estimates (marin-data output/statistics). A place's Census tab shows what its page in
// Marin Census shows: one table for each topic, the same measures in the same order (topics.json, kept in marin-data), each
// with its margin of error and what it is out of, and a value the Census does not give as "Not available" with its reason.
// Nothing is rounded or calculated here beyond showing the published number.
const CENSUS_URL = site('marin-census');
function loadCensus() {
  const dir = path.join(budget.dataDir(), 'statistics');
  const files = ['variables.jsonld', 'datasets.jsonld', 'topics.json', path.join('observations', 'acs-2024-5yr', 'county.jsonld'), path.join('observations', 'acs-2024-5yr', 'places.jsonld')];
  if (!files.every((f) => fs.existsSync(path.join(dir, f)))) return null;
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const graph = (f) => read(f)['@graph'];
  const tail = (iri) => iri.split('/').pop();
  const variables = new Map(graph('variables.jsonld').map((v) => [tail(v['@id']), { id: tail(v['@id']), name: v.name, denominator: v.measurementDenominator && tail(v.measurementDenominator['@id']) }]));
  const dataset = graph('datasets.jsonld')[0];
  const topics = read('topics.json').topics;
  const byPlace = new Map();
  for (const f of files.slice(3)) {
    for (const o of graph(f)) {
      const place = byPlace.get(o.observationAbout['@id']) || new Map();
      place.set(tail(o.variableMeasured['@id']), { unit: o.unitText, value: o.value, min: o.minValue, max: o.maxValue, margin: o.marginOfError && o.marginOfError.value });
      byPlace.set(o.observationAbout['@id'], place);
    }
  }
  // Why a value is not given, kept beside the statistics in marin-data (statistics/omitted-values.json).
  const omittedFile = path.join(budget.dataDir(), '..', 'statistics', 'omitted-values.json');
  const reasons = new Map();
  if (fs.existsSync(omittedFile)) for (const x of JSON.parse(fs.readFileSync(omittedFile, 'utf8')).omitted) reasons.set(`${x.area}|${x.variable}`, x.reason);
  const named = (dataset.name || '').replace(/(\d{4})-(\d{4})/, '$1–$2');
  return { byPlace, variables, topics, reasons, source: { label: `${dataset.publisher.name}, ${named}`, url: dataset.url || '' } };
}
const census = loadCensus();
const grouped = (n) => Math.round(n).toLocaleString('en-US');
const fixed = (n, digits) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const censusNumber = (unit, n) => (unit === 'USD' ? `$${grouped(n)}` : unit === 'percent' ? `${fixed(n, 1)}%` : unit === 'years' ? fixed(n, 1) : unit === 'persons per household' ? fixed(n, 2) : grouped(n));
// A value as Marin Census shows it: the text, and beside it the margin of error (an estimate) or nothing (a bound).
function censusEntry(m) {
  if (!m) return { kind: 'missing', text: 'Not available', margin: '' };
  if (m.value !== undefined) return { kind: 'estimate', text: censusNumber(m.unit, m.value), margin: m.margin !== undefined ? `± ${censusNumber(m.unit, m.margin)}` : '' };
  if (m.min !== undefined) return { kind: 'bound', text: `${censusNumber(m.unit, m.min)} or more`, margin: '' };
  return { kind: 'bound', text: `${censusNumber(m.unit, m.max)} or less`, margin: '' };
}
// The statistics of a place, or nothing for a place with none (a district, a facility).
const censusOf = (e) => (census && census.byPlace.get(e.rec['@id'])) || null;
// The three numbers on a place's Dashboard, each as its Census tab shows it.
const CENSUS_DASH = ['population-total', 'median-age', 'average-household-size'];
function censusDash(e) {
  const values = censusOf(e);
  if (!values) return '';
  const kpis = CENSUS_DASH.map((id) => { const entry = censusEntry(values.get(id)); return budget.kpi(census.variables.get(id).name, entry.text); }).join('');
  return `<section class="org-dash" aria-labelledby="dash-census"><h2 id="dash-census">Census</h2><div class="mm-stats-kpis">${kpis}</div>${more('census', 'Census')}</section>`;
}
// The Census tab of a place, or an empty string for a place with no statistics.
function censusTab(e) {
  const iri = e.rec['@id'];
  const values = censusOf(e);
  if (!values) return '';
  const level = '90%'; // the confidence level of the ACS margins of error, as in Marin Census (confidenceLevel in the data)
  const cell = (id) => {
    const v = census.variables.get(id);
    const entry = censusEntry(values.get(id));
    const reason = entry.kind === 'missing' ? census.reasons.get(`${iri}|${id}`) : '';
    return { v, entry, html: `<td class="census-cell census-cell--${entry.kind}"><span class="census-value">${esc(entry.text)}</span>${reason ? `<span class="census-margin">${esc(reason)}</span>` : ''}</td>` };
  };
  const topics = census.topics.map((topic) => {
    const rows = topic.measures.map((id) => {
      const { v, entry, html } = cell(id);
      const out = v.denominator ? cell(v.denominator) : null;
      const outCell = out ? `<td><span class="census-value">${esc(out.entry.text)}</span><span class="census-margin">${esc(out.v.name)}</span></td>` : '<td></td>';
      return `<tr><th scope="row">${esc(v.name)}</th>${html}<td>${esc(entry.margin)}</td>${outCell}</tr>`;
    });
    const head = ['Measure', 'Estimate', `Margin of error (${level})`, 'Out of'].map((t) => `<th scope="col">${t}</th>`).join('');
    return `<section class="place-topic"><h3>${esc(topic.name)}</h3><div class="table-scroll"><table><caption class="visually-hidden">${esc(e.label)}: ${esc(topic.name)}</caption><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`;
  });
  const source = census.source.url ? `<a href="${esc(census.source.url)}">${esc(census.source.label)}</a>` : esc(census.source.label);
  return `<section class="section" id="census" data-tab-section="census" aria-labelledby="census-heading" hidden><h2 id="census-heading">Census</h2>${topics.join('')}` +
    `<p>Source: ${source}</p><p><a href="${CENSUS_URL}?place=${encodeURIComponent(e.slug)}">${esc(e.label)} in Marin Census</a></p></section>`;
}

// The Census tab as rows for its CSV: one row for each measure, under its topic.
function censusRows(e) {
  const values = censusOf(e);
  const rows = [['Topic', 'Measure', 'Estimate', 'Margin of error (90%)', 'Out of']];
  for (const topic of census.topics) {
    for (const id of topic.measures) {
      const v = census.variables.get(id);
      const entry = censusEntry(values.get(id));
      const out = v.denominator ? `${censusEntry(values.get(v.denominator)).text} ${census.variables.get(v.denominator).name}` : '';
      rows.push([topic.name, v.name, entry.text, entry.margin, out]);
    }
  }
  return rows;
}

// ---- Places: a page for each jurisdiction and facility ----
// A place is a territory (a district, a city or town, an unincorporated community, the county) or a facility
// (a building or site). Both come from marin-data. Paths are from the docs root.
const identOf = (r, scheme) => ((r.identifier || []).find((i) => i.propertyID === scheme) || {}).value;
// What a kind is called, in the singular and the plural, comes from marin-data (organization/data/place-kinds.json).
const placeKinds = new Map(JSON.parse(fs.readFileSync(path.join(DATA, 'place-kinds.json'), 'utf8')).kinds.map((k) => [k.key, k]));
// What any kind is called (Person and People, Event and Events), from the same list.
const kindLabel = (key, plural) => { const k = placeKinds.get(key); if (!k) throw new Error(`place-kinds.json has no kind ${key}`); return plural ? k.plural : k.singular; };
// A record's code is its gs:local identifier in marin-data. It names the page, and belongs to no one app.
const placeCode = (r) => {
  const code = identOf(r, 'gs:local');
  if (!code) throw new Error(`${r.name} has no code (a gs:local identifier) in marin-data`);
  return code;
};
const PLACE_GROUPS = ['district', 'city', 'community', 'area', 'region', 'facility'].map((kind) => [kind, placeKinds.get(kind).plural]);
const PLACE_TYPE = Object.fromEntries([...placeKinds].map(([key, k]) => [key, k.singular]));
const OPERATOR_LABEL = { government: 'Government', nongovernment: 'Not government', unknown: 'Not confirmed' };
const places = [
  ...jurisdictions.map((j) => {
    const district = identOf(j, 'local:marin-supervisorial-district');
    // A district, an area or a region says so on its record (local:place-kind); otherwise the level tells a city from a community.
    const explicit = ((j.additionalProperty || []).find((x) => x.propertyID === 'local:place-kind') || {}).value;
    const kind = explicit || (!j.containedInPlace ? 'county' : district ? 'district' : j.governmentLevel === 'municipal' ? 'city' : 'community');
    return { rec: j, kind, label: district ? `District ${district}` : j.name, monitor: identOf(j, 'local:marin-mentions-monitor-id'),
      slug: placeCode(j) };
  }),
  ...facilities.map((f) => ({ rec: f, kind: 'facility', label: f.name, monitor: identOf(f, 'local:marin-mentions-monitor-id'), slug: placeCode(f) })),
];
const placeById = new Map(places.map((e) => [e.rec['@id'], e]));
{
  const seen = new Set();
  for (const e of places) { if (seen.has(e.slug)) throw new Error('Two places share the page name ' + e.slug); seen.add(e.slug); }
}
const placeUrl = (e) => `places/${e.slug}.html`;
const byLabel = (a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base', numeric: true });
const placeType = (e) => (e.kind === 'city' ? ((e.rec.alternateName || []).some((n) => /^Town of /.test(n)) ? 'Town' : 'City') : PLACE_TYPE[e.kind]);
const placeParent = (e) => e.rec.containedInPlace && placeById.get(e.rec.containedInPlace['@id']);
const placeChildren = (e, kind) => places.filter((c) => c.rec.containedInPlace && c.rec.containedInPlace['@id'] === e.rec['@id'] && (kind === 'facility') === (c.kind === 'facility')).sort(byLabel);
const placeCard = (e, from, note) => ({ id: e.slug, name: e.label, href: rel(from, placeUrl(e)), detail: note || '' });
// The supervisorial districts a place is in: all of it (geoWithin) or part of it (geoOverlaps). From marin-data.
const asList = (v) => (v ? [].concat(v) : []);
const districtLinks = (e) => [...asList(e.rec.geoWithin).map((x) => [x, false]), ...asList(e.rec.geoOverlaps).map((x) => [x, true])]
  .map(([x, part]) => ({ e: placeById.get(x['@id']), part })).filter((d) => d.e).sort((a, b) => byLabel(a.e, b.e));
// The places in a district, and whether each is only partly in it.
const districtPlaces = (d) => places.filter((c) => districtLinks(c).some((l) => l.e === d)).sort(byLabel);
const placeDash = (id, label, list, from) => dashSection(id, label, list.map((e) => placeCard(e, from)));
const countyEntry = places.find((e) => e.kind === 'county');

function placesIndex() {
  const groups = PLACE_GROUPS.map(([kind, heading]) => [heading, places.filter((e) => e.kind === kind).sort(byLabel)]).filter(([, members]) => members.length);
  const csvs = [{ id: 'table', label: 'places', rows: [['Name', 'Type', 'Part of'], ...groups.flatMap(([, members]) => members.map((e) => [e.label, placeType(e), (placeParent(e) || {}).label || '']))] }];
  const body = `<section class="hero"><h1>Places</h1>${lede('places')}${actions('places', '#main', false, csvs)}</section>` +
    groups.map(([heading, members]) => `<h2>${esc(heading)}</h2>${cardList(members.map((e) => placeCard(e, 'places')), heading)}`).join('') + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell('Places', describe('places'), body);
}

function placePage(e) {
  const r = e.rec;
  const parent = placeParent(e);
  const where = (list) => list.map((x) => `<a href="${rel('places', placeUrl(x))}">${esc(x.label)}</a>`).join(', ');
  const facts = [row('Type', esc(placeType(e)))];
  if (r.name !== e.label) facts.push(row('Official name', esc(r.name)));
  if (r.alternateName && r.alternateName.some((n) => n !== e.label && n !== r.name)) facts.push(row('Also known as', r.alternateName.filter((n) => n !== e.label && n !== r.name).map(esc).join(', ')));
  if (r.governmentLevel && e.kind !== 'facility') facts.push(row('Government level', esc(LEVEL_LABEL[r.governmentLevel] || r.governmentLevel)));
  if (parent) facts.push(row('Part of', where([parent])));
  const inDistricts = districtLinks(e);
  if (inDistricts.length) facts.push(row(inDistricts.length > 1 ? 'Districts' : 'District', inDistricts.map((d) => `<a href="${rel('places', placeUrl(d.e))}">${esc(d.e.label)}</a>${d.part ? ' (partly)' : ''}`).join(', ')));
  if (e.kind === 'facility') {
    const operator = (r.additionalProperty || []).find((p) => p.propertyID === 'local:operator-type');
    if (operator && OPERATOR_LABEL[operator.value]) facts.push(row('Run by', esc(OPERATOR_LABEL[operator.value])));
    if (r.address) facts.push(row('Address', esc(addressLine(r.address))));
    if (r.geo) facts.push(row('Coordinates', esc(`${r.geo.latitude}, ${r.geo.longitude}`)));
  }
  // The supervisor of a district: the people whose post represents it.
  const seats = roles.filter((x) => { const post = x.post && postById.get(x.post['@id']); return post && post.representsJurisdiction && post.representsJurisdiction['@id'] === r['@id']; });
  if (seats.length) facts.push(row('Supervisor', seats.map((x) => { const person = personById.get(x.member['@id']); return person ? `<a href="${rel('places', personUrl(person))}">${esc(person.name)}</a>` : esc(x.roleName); }).join(', ')));
  const subPlaces = e.kind === 'district' ? districtPlaces(e) : placeChildren(e, 'place');
  const subFacilities = placeChildren(e, 'facility');
  const partly = (x) => (e.kind === 'district' && districtLinks(x).find((l) => l.e === e).part ? 'Partly in this district' : '');
  const grid = (items, label, level) => cardList(items.map((x) => placeCard(x, 'places', partly(x))), label, level);
  // A district lists its cities and towns apart from its unincorporated communities.
  const grouped = (items) => (e.kind === 'district' ? ['city', 'community', 'area', 'region'].map((k) => [placeKinds.get(k).plural, items.filter((x) => x.kind === k)]).filter(([, g]) => g.length).map(([h, g]) => `<h3>${esc(h)}</h3>${grid(g, h, 4)}`).join('') : grid(items, 'Places'));
  const list = (id, label, items) => `<section class="section" id="${id}" data-tab-section="${id}" aria-labelledby="${id}-heading" hidden><h2 id="${id}-heading">${esc(label)}</h2>${id === 'places' ? grouped(items) : grid(items, label)}</section>`;
  const related = relatedLinks({ name: e.label, identifier: [] }, { monitor: e.monitor });
  const hasCensus = Boolean(censusOf(e));
  const dataTabs = [hasCensus && ['census', 'Census'], subPlaces.length && ['places', 'Places'], subFacilities.length && ['facilities', 'Facilities']].filter(Boolean);
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${dataTabs.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}${related.map((x) => `<a href="#${esc(x.home.id)}">${esc(x.home.label)}</a>`).join('')}${seats.length ? '<a href="#people">People</a>' : ''}<a href="#data">Data</a></nav>`;
  const dashParts = [];
  dashParts.push(...appDashParts(related));
  dashParts.push(censusDash(e));
  if (inDistricts.length) dashParts.push(dashBox('districts', inDistricts.length > 1 ? 'Districts' : 'District', dashCards(inDistricts.map((d) => placeCard(d.e, 'places')), 'Districts')));
  dashParts.push(placeDash('places', 'Places', subPlaces, 'places'), placeDash('facilities', 'Facilities', subFacilities, 'places'));
  if (seats.length) dashParts.push(dashBox('people', 'People', cardList(seats.map((x) => seatCard(x, 'places', [x.roleName])), 'People') + more('people', 'People')));
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${dashParts.join('')}</div></div>`;
  const ids = idRows(r);
  const record = [row('Record id', `<code>${esc(r['@id'])}</code>`), row('Record type', `<code>${esc(r['@type'])}</code>`)];
  if (parent) record.push(row('Part of record id', `<code>${esc(parent.rec['@id'])}</code>`));
  const dataFile = e.kind === 'facility' ? 'facilities' : 'jurisdictions';
  const tabIds = ['about', ...dataTabs.map(([id]) => id), ...related.map((x) => x.home.id), ...(seats.length ? ['people'] : []), 'data'];
  // The Census tab downloads as a CSV of its tables; the other tabs as their JSON-LD records.
  const jsonTabs = ['about', 'data', ...dataTabs.map(([id]) => id).filter((id) => id !== 'census')];
  const csvs = hasCensus ? [{ id: 'census', label: 'census', rows: censusRows(e), tab: 'census' }] : [];
  const head = `<article class="content"><h1 class="doc-title">${esc(e.label)}</h1>${tabNav}${actions('place-' + e.slug, 'article.content', true, csvs, { content: tabIds, json: jsonTabs })}`;
  const content = head + dashboard +
    `<div id="about" data-tab-section="about" hidden><section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${facts.join('')}</dl></section></div>` + censusTab(e) +
    (subPlaces.length ? list('places', 'Places', subPlaces) : '') + (subFacilities.length ? list('facilities', 'Facilities', subFacilities) : '') +
    appTabSections(related) +
    (seats.length ? `<section class="section" id="people" data-tab-section="people" aria-labelledby="people-heading" hidden><h2 id="people-heading">People</h2>${cardList(seats.map((x) => { const body = x.memberOf && byId.get(x.memberOf['@id']); return seatCard(x, 'places', [x.roleName, body && body.name]); }), 'People')}</section>` : '') +
    '<div id="data" data-tab-section="data" hidden>' +
    `<section class="section" aria-labelledby="identifiers"><h2 id="identifiers">Identifiers</h2><table><thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Scheme</th></tr></thead><tbody>${ids}</tbody></table></section>` +
    `<section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${record.join('')}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="../organization/data/${dataFile}.jsonld">${e.kind === 'facility' ? 'Facility' : 'Jurisdiction'} data (JSON-LD)</a></li></ul></section>` +
    jsonBlock({ about: [r], data: [r], ...(subPlaces.length ? { places: subPlaces.map((x) => x.rec) } : {}), ...(subFacilities.length ? { facilities: subFacilities.map((x) => x.rec) } : {}) }, '../organization/page-data.js', csvs) + '</div>' + '</article>';
  return shell(e.label, `${placeType(e)} in Marin County.`, content);
}

// Projects and campaigns come from marin-data (projects/projects.json). Each has a page with the apps that show it.
const projects = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'data', 'projects.json'), 'utf8')).projects.filter((x) => x.pulse).sort((a, b) => a.name.localeCompare(b.name));
const projectUrl = (x) => `projects/${x.id}.html`;
const projectCard = (x, from) => ({ id: x.id, name: x.name, href: rel(from, projectUrl(x)) });

function projectsIndex() {
  const csvs = [{ id: 'table', label: 'projects', rows: [['Name', 'Run by'], ...projects.map((x) => [x.name, (byId.get(x.owner) || {}).name || ''])] }];
  const body = `<section class="hero"><h1>Projects</h1>${lede('projects')}${actions('projects', '#main', false, csvs)}</section>` +
    cardList(projects.map((x) => projectCard(x, 'projects')), 'Projects', 2) + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell('Projects', describe('projects'), body);
}

function projectPage(x) {
  const related = relatedLinks({ name: x.name, identifier: [] }, { monitor: x.mentions ? 'project-' + x.id : null });
  const engage = engageFor('project', x.id);
  const owner = x.owner && byId.get(x.owner);
  const facts = [row('Type', esc(kindLabel('project'))), row('Name', esc(x.name))];
  if (owner) facts.push(row('Run by', `<a href="${rel('projects', urlOf(owner))}">${esc(owner.name)}</a>`));
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${engage.length ? '<a href="#engage">Engage</a>' : ''}${related.map((r) => `<a href="#${esc(r.home.id)}">${esc(r.home.label)}</a>`).join('')}<a href="#data">Data</a></nav>`;
  const ownerDash = owner ? dashBox('owner', 'Run by', dashCards([orgCard(owner, 'projects')], 'Run by')) : '';
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${appDashParts(related).join('')}${engageDash(engage)}${ownerDash}</div></div>`;
  const tabIds = ['about', ...(engage.length ? ['engage'] : []), ...related.map((r) => r.home.id), 'data'];
  const head = `<article class="content"><h1 class="doc-title">${esc(x.name)}</h1>${tabNav}${actions('project-' + x.id, 'article.content', true, [], { content: tabIds, json: ['about', 'data'] })}`;
  const content = head + dashboard +
    `<div id="about" data-tab-section="about" hidden><section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${facts.join('')}</dl></section></div>` +
    engageTab(engage) + appTabSections(related) +
    '<div id="data" data-tab-section="data" hidden>' +
    `<section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${row('Project id', `<code>${esc(x.id)}</code>`)}${owner ? row('Owner record id', `<code>${esc(owner['@id'])}</code>`) : ''}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="data/projects.json">Projects data (JSON)</a></li></ul></section>` +
    jsonBlock({ about: [x], data: [x] }, '../organization/page-data.js', []) + '</div>' + '</article>';
  return shell(x.name, owner ? `Project run by ${owner.name}.` : describe('projects'), content);
}

// ---- People: a page for each person in marin-data, with their post when they hold one ----
const recordCode = (r) => identOf(r, 'gs:local') || slugOf(r['@id']);
const personUrl = (p) => `people/${recordCode(p)}.html`;
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
const rolesOf = (p) => roles.filter((r) => r.member && r.member['@id'] === p['@id']);
const roleLine = (p) => rolesOf(p).map((r) => r.roleName).join('; ');
// For now Pulse lists only the people who hold a post (the supervisors).
const listedPeople = people.filter((p) => rolesOf(p).length);
const personCard = (p, from) => ({ id: recordCode(p), name: p.name, href: rel(from, personUrl(p)), detail: roleLine(p) });
// The person who holds a seat, with what tells one seat from another.
const seatCard = (r, from, detail) => {
  const person = personById.get(r.member['@id']);
  if (!person) throw new Error(`${r.roleName} has no person in marin-data`);
  return { id: recordCode(person), name: person.name, href: rel(from, personUrl(person)), detail: detail.filter(Boolean).join(' — ') };
};
// What a person or an event is, beside its monitor in Mentions: its ids, record and source.
function recordData(r, file, label) {
  const ids = idRows(r);
  return '<div id="data" data-tab-section="data" hidden>' +
    `<section class="section" aria-labelledby="identifiers"><h2 id="identifiers">Identifiers</h2><table><thead><tr><th scope="col">Name</th><th scope="col">Value</th><th scope="col">Scheme</th></tr></thead><tbody>${ids}</tbody></table></section>` +
    `<section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${row('Record id', `<code>${esc(r['@id'])}</code>`)}${row('Record type', `<code>${esc(r['@type'])}</code>`)}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="../organization/data/${file}">${esc(label)} data (JSON-LD)</a></li></ul></section>`;
}
// A page with a Dashboard, About, an app tab for each app that has the record, and Data.
function recordPage({ r, file, kind, facts, extraDash = '' }) {
  const related = relatedLinks({ name: r.name, identifier: [] }, { monitor: identOf(r, 'local:marin-mentions-monitor-id') });
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${related.map((x) => `<a href="#${esc(x.home.id)}">${esc(x.home.label)}</a>`).join('')}<a href="#data">Data</a></nav>`;
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${appDashParts(related).join('')}${extraDash}</div></div>`;
  const tabIds = ['about', ...related.map((x) => x.home.id), 'data'];
  const head = `<article class="content"><h1 class="doc-title">${esc(r.name)}</h1>${tabNav}${actions(`${kind}-${recordCode(r)}`, 'article.content', true, [], { content: tabIds, json: ['about', 'data'] })}`;
  return head + dashboard +
    `<div id="about" data-tab-section="about" hidden><section class="section" aria-labelledby="about-heading"><h2 id="about-heading">About</h2><dl class="details">${facts.join('')}</dl></section></div>` +
    appTabSections(related) + recordData(r, file, kindLabel(kind)) + jsonBlock({ about: [r], data: [r] }, '../organization/page-data.js', []) + '</div></article>';
}

function peopleIndex() {
  const list = [...listedPeople].sort(byName);
  const label = kindLabel('person', true);
  const csvs = [{ id: 'table', label: 'people', rows: [['Name', 'Post'], ...list.map((p) => [p.name, roleLine(p)])] }];
  const body = `<section class="hero"><h1>${esc(label)}</h1>${lede('people')}${actions('people', '#main', false, csvs)}</section>` +
    cardList(list.map((p) => personCard(p, 'people')), label, 2) + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell(label, describe('people'), body);
}

function personPage(p) {
  const facts = [row('Type', esc(kindLabel('person')))];
  for (const r of rolesOf(p)) {
    const post = r.post && postById.get(r.post['@id']);
    const district = post && post.representsJurisdiction && placeById.get(post.representsJurisdiction['@id']);
    const body = r.memberOf && byId.get(r.memberOf['@id']);
    facts.push(row('Post', esc(r.roleName)));
    if (body) facts.push(row('Body', `<a href="${rel('people', urlOf(body))}">${esc(body.name)}</a>`));
    if (district) facts.push(row('District', `<a href="${rel('people', placeUrl(district))}">${esc(district.label)}</a>`));
  }
  const districts = rolesOf(p).map((r) => { const post = r.post && postById.get(r.post['@id']); return post && post.representsJurisdiction && placeById.get(post.representsJurisdiction['@id']); }).filter(Boolean);
  const extraDash = districts.length ? dashBox('district', 'District', dashCards(districts.map((d) => placeCard(d, 'people')), 'District')) : '';
  return shell(p.name, roleLine(p) || 'Person in Marin County', recordPage({ r: p, file: 'people.jsonld', kind: 'person', facts, extraDash }));
}

// ---- Events: a page for each event in marin-data ----
const eventUrl = (x) => `events/${recordCode(x)}.html`;
function eventsIndex() {
  const list = [...events].sort(byName);
  const label = kindLabel('event', true);
  const csvs = [{ id: 'table', label: 'events', rows: [['Name', 'Also known as'], ...list.map((x) => [x.name, (x.alternateName || []).join('; ')])] }];
  const body = `<section class="hero"><h1>${esc(label)}</h1>${lede('events')}${actions('events', '#main', false, csvs)}</section>` +
    cardList(list.map((x) => ({ id: recordCode(x), name: x.name, href: rel('events', eventUrl(x)) })), label, 2) + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell(label, describe('events'), body);
}
function eventPage(x) {
  const facts = [row('Type', esc(kindLabel('event')))];
  if (x.alternateName && x.alternateName.length) facts.push(row('Also known as', x.alternateName.map(esc).join(', ')));
  return shell(x.name, 'Event in Marin County', recordPage({ r: x, file: 'events.jsonld', kind: 'event', facts }));
}
// The services an organization provides (their provider in marin-data), A to Z.
const servicesOf = (o) => services.filter((x) => x.provider && x.provider['@id'] === o['@id']).sort(byName);

fs.writeFileSync(path.join(OUT, 'index.html'), indexPage());
for (const o of orgs) if (!isArea(o)) fs.writeFileSync(path.join(OUT, page(o)), orgPage(o));

const AREAS = path.join(ROOT, 'service-areas');
const PROGRAMS = path.join(ROOT, 'programs');
const PLACES = path.join(ROOT, 'places');
const PROJECTS = path.join(ROOT, 'projects');
const PEOPLE = path.join(ROOT, 'people');
const EVENTS = path.join(ROOT, 'events');
for (const dir of [AREAS, PROGRAMS, PROJECTS, PEOPLE, EVENTS, ...(places.length ? [PLACES] : [])]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'styles.css'), '@import url("../organization/styles.css");\n');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.html')) fs.unlinkSync(path.join(dir, f));
}
fs.writeFileSync(path.join(AREAS, 'index.html'), serviceAreasIndex());
for (const a of areas) fs.writeFileSync(path.join(AREAS, `${areaSlug(a)}.html`), serviceAreaPage(a));
if (places.length) {
  fs.writeFileSync(path.join(PLACES, 'index.html'), placesIndex());
  for (const e of places) fs.writeFileSync(path.join(PLACES, `${e.slug}.html`), placePage(e));
}
fs.writeFileSync(path.join(PROJECTS, 'index.html'), projectsIndex());
for (const x of projects) fs.writeFileSync(path.join(PROJECTS, `${x.id}.html`), projectPage(x));
fs.writeFileSync(path.join(PEOPLE, 'index.html'), peopleIndex());
for (const p of listedPeople) fs.writeFileSync(path.join(ROOT, personUrl(p)), personPage(p));
fs.writeFileSync(path.join(EVENTS, 'index.html'), eventsIndex());
for (const x of events) fs.writeFileSync(path.join(ROOT, eventUrl(x)), eventPage(x));
const programSlugs = new Set();
for (const p of programs) {
  const s = slugOf(p['@id']);
  if (programSlugs.has(s)) throw new Error('Two programs share the page name ' + s);
  programSlugs.add(s);
  fs.writeFileSync(path.join(PROGRAMS, s + '.html'), programPage(p));
}
console.log(`Wrote organization/index.html, ${orgs.length - areas.length} organization pages, ${areas.length} service areas, ${programs.length} programs, ${places.length} places, ${projects.length} projects, ${listedPeople.length} people and ${events.length} events.`);


// ---- Wrapped: a team's year in numbers ----------------------------------------
// One file per team per year in wrapped/data/, copied from marin-data's wrapped/ (never edit the copies). Each becomes wrapped/<id>.html: every slide as a card (Marin UI's
// Wrapped slide), a Fullscreen button, and the App Shell's slide show ([data-slides]), opened by clicking a card.
// wrapped/index.html shows each Wrapped's first card, linked to its page. Words and numbers come from the file as given.
const WRAPPED = path.join(ROOT, 'wrapped');
const wrappedIcon = (name) => {
  const markup = WRAPPED_ICONS[name];
  if (!markup) throw new Error(`Wrapped icon ${name} is not in scripts/icons.js`);
  return `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${markup}</svg>`;
};
const WRAPPED_THEMES = new Set(['primary', 'secondary', 'accent', 'neutral', 'warm', 'earth', 'coral']);
// A heading with one marked word or phrase ("Wrapped", "wrap."), or all of it marked.
const wrappedHeading = (s) => {
  if (s.markAll) return `<span class="wrapped-slide__mark">${esc(s.headline)}</span>`;
  if (s.mark && s.headline.endsWith(s.mark)) return `${esc(s.headline.slice(0, -s.mark.length))}<span class="wrapped-slide__mark">${esc(s.mark)}</span>`;
  return esc(s.headline);
};
// "$4.9 million": the number, then its unit on a line of its own. Four characters or more is a long number.
const wrappedNumber = (display) => {
  const [num, ...unit] = display.split(' ');
  const size = num.length >= 4 ? ' data-wrapped-size="long"' : '';
  return `<span class="wrapped-slide__number"${size}>${esc(num)}${unit.length ? ` <span class="wrapped-slide__unit">${esc(unit.join(' '))}</span>` : ''}</span>`;
};
const wrappedMetric = (m, tag) => `<${tag} class="wrapped-slide__metric">${wrappedNumber(m.display)} <span class="wrapped-slide__label">${esc(m.label)}</span></${tag}>`;

function wrappedSlide(w, s, counted, open) {
  if (!WRAPPED_THEMES.has(s.theme)) throw new Error(`${w.id}: slide ${s.id} has an unknown theme ${s.theme}`);
  const n = counted.indexOf(s);
  const pill = n >= 0 ? `${String(n + 1).padStart(2, '0')} / ${String(counted.length).padStart(2, '0')}` : String(w.year);
  const eyebrow = n >= 0 ? w.title : w.name;
  const top = `<div class="wrapped-slide__top"><p class="wrapped-slide__eyebrow">${esc(eyebrow)}</p><p class="wrapped-slide__pill${n >= 0 ? ' wrapped-slide__count' : ''}">${esc(pill)}</p></div>`;
  const art = s.type === 'summary' ? '' : `<span class="wrapped-slide__art" aria-hidden="true">${wrappedIcon(s.icon)}</span>`;
  let content = '';
  if (s.type === 'intro') content = `<p class="wrapped-slide__text">${esc(s.text || w.description)}</p>`;
  else if (s.type === 'metric') content = wrappedMetric(s.metrics[0], 'p');
  else if (s.type === 'comparison') content = `<ul class="wrapped-slide__metrics${s.layout === 'lead' ? ' wrapped-slide__metrics--lead' : ''}">${s.metrics.map((m) => wrappedMetric(m, 'li')).join('')}</ul>`;
  else if (s.type === 'summary') {
    const tiles = s.highlightSlideIds.map((id) => {
      const h = w.slides.find((x) => x.id === id);
      if (!h || !h.metrics) throw new Error(`${w.id}: summary names ${id}, which is not a metric or comparison slide`);
      const m = h.summary || h.metrics[0];
      return `<li class="wrapped-slide__tile" data-wrapped-theme="${h.theme}"><strong>${esc(m.display)}</strong> <span>${esc(m.label)}</span></li>`;
    });
    tiles.push(`<li class="wrapped-slide__tile wrapped-slide__tile--closing" data-wrapped-theme="${s.theme}"><strong>${esc(w.closing)}</strong> <span>${esc(w.hashtag)}</span></li>`);
    content = `<ul class="wrapped-slide__tiles">${tiles.join('')}</ul>`;
  }
  return `<section class="wrapped-slide" id="${esc(s.id)}" data-wrapped-type="${s.type}" data-wrapped-theme="${s.theme}" aria-labelledby="${esc(s.id)}-title">` +
    `<h2 id="${esc(s.id)}-title">${wrappedHeading(s)}</h2>${top}${art}${content}${open(s)}</section>`;
}

const wrappedFiles = fs.existsSync(path.join(WRAPPED, 'data'))
  ? fs.readdirSync(path.join(WRAPPED, 'data')).filter((f) => f.endsWith('.json')).sort()
    .map((f) => { const w = JSON.parse(fs.readFileSync(path.join(WRAPPED, 'data', f), 'utf8')); if (`${w.id}.json` !== f) throw new Error(`wrapped/data/${f}: its id is ${w.id}`); return w; })
  : [];
const countedSlides = (w) => w.slides.filter((s) => s.type === 'metric' || s.type === 'comparison');

function wrappedPage(w) {
  const counted = countedSlides(w);
  const subject = programs.find((p) => p['@id'] === w.subject) || orgs.find((o) => o['@id'] === w.subject);
  if (!subject) throw new Error(`${w.id}: subject ${w.subject} is not a Pulse program or organization`);
  const subjectUrl = rel('wrapped', subject['@type'] === 'Program' ? programUrl(subject) : urlOf(subject));
  const open = (s) => `<button type="button" class="wrapped-slide__open" data-slides-start aria-label="Fullscreen: ${esc(s.headline)}" title="Fullscreen" hidden>${wrappedIcon('maximize')}</button>`;
  const source = w.source.url ? `<a href="${esc(w.source.url)}">${esc(w.source.text)}</a>` : esc(w.source.text);
  const body = `<section class="hero"><h1>${esc(w.title)} ${esc(String(w.year))}</h1><p class="lede">${esc(w.description)}</p>${actions(w.id, '#main')}` +
    `<p><a href="${esc(subjectUrl)}">${esc(subject.name)}</a></p>` +
    `<p><button type="button" class="primary" data-slides-open="slides" data-icon="maximize" hidden>Fullscreen</button></p></section>` +
    `<div class="wrapped-grid" id="slides" data-slides data-slides-name="${esc(w.title)}">${w.slides.map((s) => wrappedSlide(w, s, counted, open)).join('')}</div>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><p>${source}</p></section>`;
  return shell(`${w.title} ${w.year}`, w.description, body);
}

function wrappedIndex() {
  // Each Wrapped's first card, newest year first, then by name; the whole card links to its page.
  const list = [...wrappedFiles].sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
  const cards = list.map((w) => {
    // Slide ids repeat across files, so each card takes its Wrapped's id.
    const first = { ...w.slides[0], id: w.id };
    const counted = countedSlides(w).map((s) => (s === w.slides[0] ? first : s));
    const link = () => `<a class="wrapped-slide__open" href="${esc(w.id)}.html" aria-label="${esc(`${w.title} ${w.year}`)}"></a>`;
    return wrappedSlide(w, first, counted, link);
  }).join('');
  const body = `<section class="hero"><h1>Wrapped</h1>${lede('wrapped')}${actions('wrapped', '#main')}</section><div class="wrapped-grid">${cards}</div>`;
  return shell('Wrapped', describe('wrapped'), body);
}

if (wrappedFiles.length) {
  fs.writeFileSync(path.join(WRAPPED, 'styles.css'), '@import url("../organization/styles.css");\n');
  fs.writeFileSync(path.join(WRAPPED, 'index.html'), wrappedIndex());
  for (const w of wrappedFiles) fs.writeFileSync(path.join(WRAPPED, `${w.id}.html`), wrappedPage(w));
}

// Every page carries the content and referrer policy from security.json; write it onto the pages just built, last,
// so the Wrapped pages have it too.
require('child_process').execFileSync('python3', [require('path').join(__dirname, 'sync-security-meta.py'), '--write'], { stdio: 'inherit' });
