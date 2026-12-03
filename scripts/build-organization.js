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
const { actions, jsonBlock } = require('./page-actions');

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
// A result card as the apps draw one, for records that are built into the page.
const BUDGET_NOTE = budget.BUDGET_NOTE;
const resultCard = ({ badge, title, href, byline, figures, text }) => `<li class="app-card mm-card"><div class="mm-card__body">${badge ? `<div class="mm-card__meta"><span class="app-badge">${esc(badge)}</span></div>` : ''}<h3 class="mm-card__title">${href ? `<a href="${esc(href)}">${esc(title)}</a>` : esc(title)}</h3>${byline ? `<p class="mm-card__byline">${byline}</p>` : ''}${figures ? `<p class="mm-card__byline">${esc(figures)}</p>` : ''}${text ? `<p class="mm-card__text">${esc(text)}</p>` : ''}</div></li>`;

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
  'local:marin-links-agency-id': 'Agency id (Marin Links)',
  'local:marin-links-agency-code': 'Agency code (Marin Links)',
  'local:marin-mentions-monitor-id': 'Monitor id (Marin Mentions)',
  'local:marin-budget-department-code': 'Department code (Budget)',
  'local:marin-service-area-id': 'Service area id',
  'gs:local': 'Local id',
};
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

const { ICON_APP, ICON_BUILDING, ICON_LAYERS, ICON_MAP_PIN, ICON_TIMELINE, ICON_USER, ICON_USERS, ICON_CALENDAR, ICON_SIGNPOST, ICON_ENGAGE } = require('./icons');
const iconFor = (o) => (o.organizationClassification === 'serviceArea' ? ICON_LAYERS : ICON_BUILDING);
const FAVICON = "<link rel=\"icon\" type=\"image/svg+xml\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='10' fill='%23000'/%3E%3Cg fill='none' stroke='%23e5b53b' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round' transform='translate(9,9) scale(1.25)'%3E" + ICON_BUILDING.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/"/g, "'") + "%3C/g%3E%3C/svg%3E\">";

// A Dashboard link to a tab says it holds more: "All Programs".
const allLinks = (html) => html.replace(/(<p class="org-dash__more"><a [^>]*>)/g, '$1All ');
function shell(title, description, body) {
  // A page is one folder below the app's root: data-app-root points the app name at the home page. The page's own title is its one h1.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Marin Pulse</title>${FAVICON}<meta name="description" content="${esc(description)}"><link rel="stylesheet" href="styles.css"></head><body data-app-id="marin-pulse" data-app-root="../"><a class="skip-link" href="#main">Skip to main content</a><marin-os-banner></marin-os-banner><marin-app-header app-name="Marin Pulse" app-description="County of Marin organization, places, projects, people and events." title-heading="false"><template data-icon><svg viewBox="0 0 24 24">${ICON_APP}</svg></template></marin-app-header><main id="main" class="page" tabindex="-1">${allLinks(body)}</main><marin-app-footer app-name="Marin Pulse" app-url="../"></marin-app-footer><script src="../vendor/marinos/marinos.js" defer></script></body></html>\n`;
}

function card(o) {
  return `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${iconFor(o)}</svg></span><h3><a href="${rel('organization', urlOf(o))}">${esc(o.name)}</a></h3></article>`;
}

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
  const body = `<section class="hero"><h1>Organization</h1><p class="lede">Departments, offices, the legislature and other bodies of the <a href="${rel('organization', urlOf(county))}">${esc(county.name)}</a>.</p>${actions('organization', '#main', false, csvs)}</section>` +
    groups.map(([kind, members]) => `<h2>${esc(groupHeading(kind, members))}</h2><section class="docs-grid" aria-label="${esc(groupHeading(kind, members))}">${members.map(card).join('')}</section>`).join('') + jsonBlock(null, './page-data.js', csvs);
  return shell('Organization', 'Departments, offices, the legislature and other bodies of the County of Marin.', body);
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
    list.map((c) => `<h3><a href="${esc(c.url)}">${esc(c.name)}</a></h3><div class="docs-grid docs-grid--3">${c.questions.map((q) => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_ENGAGE}</svg></span><h3><a href="${esc(q.url)}">${esc(q.text)}</a></h3></article>`).join('')}</div>`).join('') + '</section>'
  : '');
const engageDash = (list) => dashSection('engage', 'Engage', list, () => ICON_ENGAGE, (c) => esc(c.url));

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
    const root = LOCAL ? app.local : app.base;
    const hrefFor = (cfg) => root + (cfg && cfg.useParam === false && !cfg.query ? '' : '?' + new URLSearchParams({ ...((cfg && cfg.query) || {}), ...(cfg && cfg.useParam === false ? {} : { [app.param]: (app.includeChildren ? values : [value]).join(',') }) }).toString());
    // An app that includes divisions (Mentions) also reads the files of the bodies under this one.
    const values = [value];
    if (app.includeChildren) {
      const scheme = app.value.replace(/^identifier:/, '');
      const walk = (x) => childrenOf(x).forEach((k) => { const f = (k.identifier || []).find((i) => i.propertyID === scheme); if (f && !values.includes(f.value)) values.push(f.value); walk(k); });
      walk(o);
    }
    out.push({ app, root, value, values, text: app.linkText ? app.linkText.replace('{name}', o.name) : `${o.name} ${app.appName}`, icon: app.icon, home: { id: app.id, label: app.appName, cfg: app.home, href: hrefFor(app.home) }, stats: app.stats ? { id: app.id + '-stats', label: app.appName + ' stats', cfg: app.stats, href: hrefFor(app.stats) } : null });
  }
  return out;
}

// A short list on a Dashboard: secondary cards, three to a row, with only whole rows shown, and a link to the tab.
const dashShown = (n) => (n <= 3 ? n : Math.min(6, n - (n % 3)));
// A card with no page of its own (a service) has no link: href returns nothing.
const dashCards = (list, icon, href) => `<div class="docs-grid docs-grid--3">${list.slice(0, dashShown(list.length)).map((x) => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${icon(x)}</svg></span><h3>${href(x) ? `<a href="${href(x)}">${esc(x.name)}</a>` : esc(x.name)}</h3></article>`).join('')}</div>`;
const dashSection = (id, label, list, icon, href) => (list.length ? `<section class="org-dash" aria-labelledby="dash-${esc(id)}"><h2 id="dash-${esc(id)}">${esc(label)}</h2>${dashCards(list, icon, href)}<p class="org-dash__more"><a href="#${esc(id)}">${esc(label)}</a></p></section>` : '');
const programsDash = (list, from) => dashSection('programs', 'Programs', list, () => ICON_LAYERS, (p) => rel(from, programUrl(p)));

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
// What a tab shows, without its section around it.
const tabBody = (tab) => {
  const { r } = tab;
  const appLink = `<p><a href="${esc(tab.href)}">${esc(r.text)}</a></p>`;
  const c = tab.cfg;
  // An app with no data view yet gets its link as a card, until it has one.
  if (!c || c.kind === 'link') return `<div class="docs-grid"><article class="app-card"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${r.icon}</svg></span><h3><a href="${esc(tab.href)}">${esc(r.text)}</a></h3></article></div>`;
  if (c.kind === 'records') {
    const attrs = toAttrs([['data-app-name', r.app.appName], ['data-noun', c.noun], ['data-src', srcOf(r, c.dataBase || r.root, c.src)], ['data-records', c.records],
      ['data-exclude', c.exclude], ['data-unique', c.unique], ['data-empty-text', c.emptyText], ['data-columns', c.columns], ['data-hidden-path', c.hiddenPath], ['data-hidden-text', c.hiddenText],
      ['data-match', c.match], ['data-value', c.match ? r.value : null], ['data-title', c.title], ['data-link', c.link], ['data-link-template', c.linkTemplate && r.root + c.linkTemplate], ['data-meta', c.meta], ['data-badge', c.badge], ['data-text', c.text], ['data-sort', c.sort], ['data-timeframe', c.timeframe],
      ['data-group', c.group], ['data-group-link', c.groupLink && r.root + c.groupLink], ['data-group-date', c.groupDate], ['data-group-noun', c.groupNoun]]);
    return `<div data-record-list ${attrs}></div>${appLink}`;
  }
  // Stats: the numbers, then the charts, as the app lays them out.
  const parts = [];
  if (c.intro) parts.push(`<p>${esc(c.intro)}</p>`);
  if (c.kpis) {
    const k = c.kpis;
    const attrs = toAttrs([...dataAttrs(r, c, k), ['data-compute', k.compute], ['data-fields', k.fields]]);
    parts.push(`<div data-key-numbers ${attrs}></div>`);
  }
  if (c.charts && c.charts.length) {
    const cards = c.charts.map((chart) => `<div data-chart ${toAttrs([...dataAttrs(r, c, chart), ['data-chart-lib', '../vendor/chart.min.js'], ['data-chart-title', chart.title], ['data-kind', chart.kind],
      ['data-date', chart.date], ['data-bucket', chart.bucket], ['data-group', chart.group], ['data-sum', chart.sum], ['data-top', chart.top], ['data-empty-text', c.emptyText]])}></div>`).join('');
    parts.push(`<div class="mm-stats-grid">${cards}</div>`);
  }
  return parts.join('') + appLink;
};
// One tab per app. An app with Stats has two sub-tabs: Home, then Stats.
const appTabSections = (related) => related.map((r) => {
  const id = r.home.id;
  const open = `<section class="section" id="${esc(id)}" data-tab-section="${esc(id)}" aria-labelledby="${esc(id)}-heading" hidden><h2 id="${esc(id)}-heading">${esc(r.home.label)}</h2>`;
  const views = [r.stats && ['Stats', r.stats]].filter(Boolean);
  if (!views.length) return `${open}${tabBody({ ...r.home, r })}</section>`;
  return `${open}<div data-subtabs><nav class="org-subtabs" data-subtabs-nav aria-label="${esc(r.home.label)} sections"><a href="#${esc(id)}">Home</a>${views.map(([label, v]) => `<a href="#${esc(v.id)}">${esc(label)}</a>`).join('')}</nav>` +
    `<div id="${esc(id)}-home" data-subtab>${tabBody({ ...r.home, r })}</div>` +
    views.map(([, v]) => `<div id="${esc(v.id)}" data-subtab hidden>${tabBody({ ...v, r })}</div>`).join('') + '</div></section>';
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
        ['data-match', c.match], ['data-value', c.match ? r.value : null], ['data-title', c.title], ['data-link', c.link], ['data-link-template', c.linkTemplate && r.root + c.linkTemplate], ['data-meta', c.meta], ['data-badge', c.badge], ['data-text', c.text], ['data-sort', c.sort], ['data-timeframe', c.timeframe],
        ['data-group', c.group], ['data-group-link', c.groupLink && r.root + c.groupLink], ['data-group-date', c.groupDate], ['data-group-noun', c.groupNoun]]);
      inner = `<div data-record-list ${attrs}></div>`;
    } else inner = `<p><a href="${esc(r.home.href)}">${esc(r.text)}</a></p>`;
    // The first chart of the app's Stats sits above its records; hidden when there is nothing to draw.
    const sc = r.stats && r.stats.cfg;
    const lead = sc && sc.charts && sc.charts.length ? `<div class="mm-stats-grid"><div data-chart ${toAttrs([...dataAttrs(r, sc, sc.charts[0]), ['data-chart-lib', '../vendor/chart.min.js'], ['data-chart-title', sc.charts[0].title], ['data-kind', sc.charts[0].kind],
      ['data-date', sc.charts[0].date], ['data-bucket', sc.charts[0].bucket], ['data-group', sc.charts[0].group], ['data-sum', sc.charts[0].sum], ['data-top', sc.charts[0].top], ['data-hide-empty', '']])}></div></div>` : '';
    dashParts.push(`<section class="org-dash" aria-labelledby="dash-${esc(id)}"><h2 id="dash-${esc(id)}">${esc(r.home.label)}</h2>${lead}${inner}${r.app && r.app.id === 'mentions' ? `<p class="org-dash__more"><a href="${esc(r.home.href)}">${esc(r.text)}</a></p>` : more(id, r.home.label)}</section>`);
  }
  return dashParts;
}

function orgPage(o) {
  const parent = parentOf(o);
  const kids = childrenOf(o);
  const area = o.areaServed && jurById.get(o.areaServed['@id']);
  const desc = parent ? `${typeLabel(o)} of ${parent === county ? 'the ' : ''}${parent.name}.` : `The government of the ${o.name}.`;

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
    ? `<section class="section" id="${subId}" data-tab-section="${subId}" aria-labelledby="${subId}-heading" hidden><h2 id="${subId}-heading">${esc(subHeading)}</h2><div class="docs-grid">${kids.map(card).join('')}</div></section>`
    : '';
  const related = relatedLinks(o);
  const ids = (o.identifier || []).map((i) => `<tr><td>${esc(SCHEME_LABEL[i.propertyID] || i.propertyID)}</td><td><code>${esc(i.value)}</code></td><td><code>${esc(i.propertyID)}</code></td></tr>`).join('');
  const record = [row('Record id', `<code>${esc(o['@id'])}</code>`), row('Record type', `<code>${esc(o['@type'])}</code>`)];
  if (parent) record.push(row('Parent record id', `<code>${esc(parent['@id'])}</code>`));
  if (area) record.push(row('Area served record id', `<code>${esc(area['@id'])}</code>`));

  // Programs this body administers, with those of the bodies under it.
  const ownPrograms = programsOf(o);
  const programsTab = ownPrograms.length
    ? `<section class="section" id="programs" data-tab-section="programs" aria-labelledby="programs-heading" hidden><h2 id="programs-heading">Programs</h2><ul class="search-results-list" aria-label="Programs">` +
      ownPrograms.map((p) => resultCard({ title: p.name, href: rel('organization', programUrl(p)), text: p.description && cleanText(p.description) })).join('') + '</ul></section>'
    : '';
  // The people who hold seats in this body.
  const seats = roles.filter((r) => r.memberOf && r.memberOf['@id'] === o['@id']);
  const peopleTab = seats.length
    ? `<section class="section" id="people" data-tab-section="people" aria-labelledby="people-heading" hidden><h2 id="people-heading">People</h2><ul class="search-results-list" aria-label="People">` +
      seats.map((r) => {
        const person = personById.get(r.member['@id']);
        const post = r.post && postById.get(r.post['@id']);
        const district = post && post.representsJurisdiction && jurById.get(post.representsJurisdiction['@id']);
        return resultCard({ badge: post && post.roleClassification ? post.roleClassification.charAt(0).toUpperCase() + post.roleClassification.slice(1) : '', title: person ? person.name : r.roleName, href: person && rel('organization', personUrl(person)),
          byline: [esc(r.roleName), district && (placeById.get(district['@id']) ? `<a href="${rel('organization', placeUrl(placeById.get(district['@id'])))}">${esc(district.name)}</a>` : esc(district.name)), post && termLabel(post.termDuration) && esc(termLabel(post.termDuration))].filter(Boolean).join(' — ') });
      }).join('') + '</ul></section>'
    : '';
  // The budget book's figures for this body, when it has any.
  // The County itself has no tab until the book's countywide tables are read.
  const budgetTab = o.organizationClassification === 'government' ? '' : budget.organizationBudget(budgetData, o, kids, (c) => rel('organization', urlOf(c)), parent);
  // The projects this body runs (their owner in marin-data) and the services it provides.
  const ownProjects = projects.filter((x) => x.owner === o['@id']);
  const projectsTab = ownProjects.length
    ? `<section class="section" id="projects" data-tab-section="projects" aria-labelledby="projects-heading" hidden><h2 id="projects-heading">${esc(kindLabel('project', true))}</h2><div class="docs-grid">${ownProjects.map((x) => projectCard(x, 'organization', 'h3')).join('')}</div></section>`
    : '';
  const ownServices = servicesOf(o);
  const servicesTab = ownServices.length
    ? `<section class="section" id="services" data-tab-section="services" aria-labelledby="services-heading" hidden><h2 id="services-heading">${esc(kindLabel('service', true))}</h2><ul class="search-results-list" aria-label="${esc(kindLabel('service', true))}">` +
      ownServices.map((x) => resultCard({ title: x.name, byline: x.alternateName && x.alternateName.length ? esc('Also known as ' + x.alternateName.join(', ')) : '' })).join('') + '</ul></section>'
    : '';
  const engage = engageFor('organization', slugOf(o['@id']));
  const dataTabs = [subTab && [subId, subHeading], ownPrograms.length && ['programs', 'Programs'], budgetTab && ['budget', 'Budget'], seats.length && ['people', 'People'], ownProjects.length && ['projects', kindLabel('project', true)], ownServices.length && ['services', kindLabel('service', true)], engage.length && ['engage', 'Engage']].filter(Boolean);

  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${dataTabs.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}${related.map((r) => `<a href="#${esc(r.home.id)}">${esc(r.home.label)}</a>`).join('')}<a href="#data">Data</a></nav>`;
  const tabSections = appTabSections(related);
  // Dashboard: a tight look at each of the other tabs, each with a link to the tab for more.
  // A card links to its tab for more; the Mentions card links out to Marin Mentions, on the past 60 days.
  const dashList = (items) => `<ul class="org-dash__list">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  const SHOWN = 5;
  const dashParts = [];
  if (budgetTab) dashParts.push(`<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2>${budget.organizationKpis(budgetData, o, parent)}${budget.organizationTypeChart(budgetData, o)}${more('budget', 'Budget')}</section>`);
  if (seats.length) dashParts.push(`<section class="org-dash" aria-labelledby="dash-people"><h2 id="dash-people">People</h2>${dashList(seats.slice(0, SHOWN).map((r) => { const person = personById.get(r.member['@id']); return person ? `<a href="${rel('organization', personUrl(person))}">${esc(person.name)}</a>, ${esc(r.roleName)}` : esc(r.roleName); }))}${more('people', 'People')}</section>`);
  dashParts.push(...appDashParts(related));
  dashParts.push(engageDash(engage));
  dashParts.push(dashSection('projects', kindLabel('project', true), ownProjects, () => ICON_TIMELINE, (x) => rel('organization', projectUrl(x))));
  dashParts.push(dashSection('services', kindLabel('service', true), ownServices, () => ICON_SIGNPOST, () => ''));
  // Divisions and Programs come last, below the apps' records.
  dashParts.push(dashSection(subId, subHeading, kids, iconFor, (c) => rel('organization', urlOf(c))));
  dashParts.push(programsDash(ownPrograms, 'organization'));
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${dashParts.join('')}</div></div>`;
  // A CSV for each table the page holds: its programs, and its budget figures.
  const csvs = [];
  if (ownPrograms.length) csvs.push({ id: 'programs', label: 'programs', rows: [['Program', 'Administered by', 'Description'], ...ownPrograms.map((p) => { const by = byId.get([].concat(p.administeredBy)[0]['@id']); return [p.name, by ? by.name : '', p.description ? cleanText(p.description) : '']; })] });
  if (budgetTab && o.organizationClassification !== 'government') csvs.push(...budget.organizationCsvs(budgetData, o, kids));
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

  return shell(o.name, o.description ? cleanDescription(o.description) : desc, body);
}

// ---- Service areas: a page for each, listing its programs ----
// A program card is its title (a link to its page) and its description.
const programCard = (p, from) => resultCard({ title: p.name, href: rel(from, programUrl(p)), text: p.description && cleanText(p.description) });
const areas = orgs.filter(isArea).sort(byOrgName);

function serviceAreasIndex() {
  const cards = areas.map((a) => {
    const n = programsOf(a).length;
    return `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_LAYERS}</svg></span><h2><a href="./${areaSlug(a)}.html">${esc(a.name)}</a></h2><p>${n} ${n === 1 ? 'program' : 'programs'}</p></article>`;
  }).join('');
  const csvs = [{ id: 'table', label: 'service areas', rows: [['Service area', 'Programs'], ...areas.map((a) => [a.name, programsOf(a).length])] }];
  return shell('Service areas', 'The groups of departments that make up the County of Marin.',
    `<section class="hero"><h1>Service areas</h1><p class="lede">The groups of departments that make up the <a href="../organization/${page(county)}">${esc(county.name)}</a>, with the programs of each.</p>${actions('service-areas', '#main', false, csvs)}</section><section class="docs-grid" aria-label="Service areas">${cards}</section>` + jsonBlock(null, '../organization/page-data.js', csvs), ICON_LAYERS);
}

function serviceAreaPage(a) {
  const own = programsOf(a);
  // Its budget: the departments over three years, from the budget book.
  const b = budgetData ? budget.areaBudget(budgetData, a, { orgById: byId, orgHref: (o) => rel('service-areas', urlOf(o)) }) : null;
  const csvs = [{ id: 'table', label: 'programs', rows: [['Program', 'Administered by', 'Description'], ...own.map((p) => { const by = byId.get([].concat(p.administeredBy)[0]['@id']); return [p.name, by ? by.name : '', p.description ? cleanText(p.description) : '']; })] }];
  csvs[0].tab = 'programs';
  if (b) csvs[0].id = 'programs', csvs.push({ id: 'budget', label: 'budget', rows: [['Service area', 'Department or division', ...budget.YEARS.map((y) => y.label), 'Change', 'FTE'], ...b.csvRows], tab: 'budget' });
  const budgetTab = b
    ? `<section class="section" id="budget" data-tab-section="budget" aria-labelledby="budget-heading" hidden><h2 id="budget-heading">Budget</h2>` +
      `<div class="mm-stats-kpis">${budget.kpi('Expenditures, FY 2026-27', budget.millions(budget.val(b.totals[2])))}${b.ad ? budget.kpi('Full-time equivalent staff', budget.fteText(b.ad.sa.fte_fy2026_27)) : ''}</div>` +
      `<h3 id="budget-departments">Departments</h3>${b.chart}${b.table}` +
      budget.sourceList(budgetData, b.pages, [['Budget lines (JSON-LD)', budget.BUDGET_SITE + 'budget/data/budget-lines.jsonld']], 'Figures are whole dollars as printed; the final edition still labels FY 2026-27 as Proposed. Each program\'s own figures are on its page.') + '</section>'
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
    ? `<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2><div class="mm-stats-kpis">${budget.kpi('Expenditures, FY 2026-27', budget.millions(budget.val(b.totals[2])))}${b.ad ? budget.kpi('Full-time equivalent staff', budget.fteText(b.ad.sa.fte_fy2026_27)) : ''}</div><p class="org-dash__more"><a href="#budget">Budget</a></p></section>`
    : `<section class="org-dash" aria-labelledby="dash-about"><h2 id="dash-about">About</h2><dl class="details">${aboutFacts.join('')}</dl><p class="org-dash__more"><a href="#about">About</a></p></section>`) + areaPrograms + `</div></div>`;
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a><a href="#programs">Programs</a>${b ? '<a href="#budget">Budget</a>' : ''}<a href="#data">Data</a></nav>`;
  const body = `<article class="content"><h1 class="doc-title">${esc(a.name)}</h1>${tabNav}${actions('service-area-' + areaSlug(a), 'article.content', true, csvs, { content: ['about', 'programs', b ? 'budget' : '', 'data'].filter(Boolean), json: ['about', 'programs', b ? 'budget' : '', 'data'].filter(Boolean) })}` +
    dashboard + aboutTab +
    `<section class="section" id="programs" data-tab-section="programs" aria-labelledby="programs-heading" hidden><h2 id="programs-heading">Programs</h2><ul class="search-results-list" aria-label="Programs">${own.map((p) => programCard(p, 'service-areas')).join('')}</ul></section>` +
    budgetTab +
    `<div id="data" data-tab-section="data" hidden><section class="section" aria-labelledby="record"><h2 id="record">Record</h2><dl class="details">${row('Record id', `<code>${esc(a['@id'])}</code>`)}${row('Record type', `<code>${esc(a['@type'])}</code>`)}</dl></section>` +
    `<section class="section" aria-labelledby="source"><h2 id="source">Source</h2><ul><li><a href="../organization/data/organizations.jsonld">Organization data (JSON-LD)</a></li><li><a href="../organization/data/programs.jsonld">Program data (JSON-LD)</a></li>${b ? `<li><a href="${budget.BUDGET_SITE}budget/data/budget-lines.jsonld">Budget lines (JSON-LD)</a></li>` : ''}</ul>${sources.budgetBook ? `<p class="app-help-text">Descriptions and programs come from the ${esc(sources.budgetBook.title)}.</p>` : ''}</section></div>` +
    jsonBlock({ about: [a, ...kids], programs: own, budget: b ? budget.linesFor(budgetData, a['@id']) : [], data: [a] }, '../organization/page-data.js', csvs) + '</article>';
  return shell(a.name, `Service area of the ${county.name}.`, body);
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
  const budgetTab = budget.programBudget(budgetData, p, p.name, (id) => { const f = budgetData && budgetData.fundById.get(id); return f ? `${budget.BUDGET_SITE}budget/funds/${budget.fundSlug(f)}.html` : null; });
  const kpis = budget.programKpis(budgetData, p);
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${budgetTab ? '<a href="#budget">Budget</a>' : ''}<a href="#data">Data</a></nav>`;
  // The Dashboard is a tight look at the other tabs, each with a link to the tab. A program with no figures in the book has only About.
  const dashboard = `<div id="dashboard" data-tab-section="dashboard"><div class="org-dashboard">` + (kpis
    ? `<section class="org-dash" aria-labelledby="dash-budget"><h2 id="dash-budget">Budget</h2>${kpis}<p class="org-dash__more"><a href="#budget">Budget</a></p></section>`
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
  return shell(p.name, p.description ? cleanText(p.description) : `Program of the ${county.name}.`, body);
}

// ---- Census: the numbers for a place, from the statistics in marin-data ----
// American Community Survey 5-year estimates (marin-data output/statistics). A place's Census tab shows what its page in
// Marin Census shows: one table for each topic, the same measures in the same order (topics.json, kept in marin-data), each
// with its margin of error and what it is out of, and a value the Census does not give as "Not available" with its reason.
// Nothing is rounded or calculated here beyond showing the published number.
const CENSUS_URL = 'https://marincountygov.github.io/marin-census/';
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
const placeCard = (e, from, note) => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_MAP_PIN}</svg></span><h3><a href="${rel(from, placeUrl(e))}">${esc(e.label)}</a></h3>${note ? `<p>${esc(note)}</p>` : ''}</article>`;
// The supervisorial districts a place is in: all of it (geoWithin) or part of it (geoOverlaps). From marin-data.
const asList = (v) => (v ? [].concat(v) : []);
const districtLinks = (e) => [...asList(e.rec.geoWithin).map((x) => [x, false]), ...asList(e.rec.geoOverlaps).map((x) => [x, true])]
  .map(([x, part]) => ({ e: placeById.get(x['@id']), part })).filter((d) => d.e).sort((a, b) => byLabel(a.e, b.e));
// The places in a district, and whether each is only partly in it.
const districtPlaces = (d) => places.filter((c) => districtLinks(c).some((l) => l.e === d)).sort(byLabel);
const placeDash = (id, label, list, from) => dashSection(id, label, list.map((e) => ({ name: e.label, e })), () => ICON_MAP_PIN, (x) => rel(from, placeUrl(x.e)));
const countyEntry = places.find((e) => e.kind === 'county');

function placesIndex() {
  const groups = PLACE_GROUPS.map(([kind, heading]) => [heading, places.filter((e) => e.kind === kind).sort(byLabel)]).filter(([, members]) => members.length);
  const csvs = [{ id: 'table', label: 'places', rows: [['Name', 'Type', 'Part of'], ...groups.flatMap(([, members]) => members.map((e) => [e.label, placeType(e), (placeParent(e) || {}).label || '']))] }];
  const body = `<section class="hero"><h1>Places</h1><p class="lede">The ${PLACE_GROUPS.map(([, plural]) => plural.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')} of <a href="./${countyEntry.slug}.html">${esc(countyEntry.label)}</a>.</p>${actions('places', '#main', false, csvs)}</section>` +
    groups.map(([heading, members]) => `<h2>${esc(heading)}</h2><section class="docs-grid" aria-label="${esc(heading)}">${members.map((e) => placeCard(e, 'places')).join('')}</section>`).join('') + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell('Places', 'The districts, cities and towns, communities and facilities of Marin County.', body);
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
  const seatCard = (x) => { const person = personById.get(x.member['@id']); const body = x.memberOf && byId.get(x.memberOf['@id']);
    return resultCard({ title: person ? person.name : x.roleName, href: person && rel('places', personUrl(person)), byline: [esc(x.roleName), body && `<a href="${rel('places', urlOf(body))}">${esc(body.name)}</a>`].filter(Boolean).join(' — ') }); };
  if (seats.length) facts.push(row('Supervisor', seats.map((x) => { const person = personById.get(x.member['@id']); return person ? `<a href="${rel('places', personUrl(person))}">${esc(person.name)}</a>` : esc(x.roleName); }).join(', ')));
  const subPlaces = e.kind === 'district' ? districtPlaces(e) : placeChildren(e, 'place');
  const subFacilities = placeChildren(e, 'facility');
  const partly = (x) => (e.kind === 'district' && districtLinks(x).find((l) => l.e === e).part ? 'Partly in this district' : '');
  const grid = (items) => `<div class="docs-grid">${items.map((x) => placeCard(x, 'places', partly(x))).join('')}</div>`;
  // A district lists its cities and towns apart from its unincorporated communities.
  const grouped = (items) => (e.kind === 'district' ? ['city', 'community', 'area', 'region'].map((k) => [placeKinds.get(k).plural, items.filter((x) => x.kind === k)]).filter(([, g]) => g.length).map(([h, g]) => `<h3>${esc(h)}</h3>${grid(g)}`).join('') : grid(items));
  const list = (id, label, items) => `<section class="section" id="${id}" data-tab-section="${id}" aria-labelledby="${id}-heading" hidden><h2 id="${id}-heading">${esc(label)}</h2>${id === 'places' ? grouped(items) : grid(items)}</section>`;
  const related = relatedLinks({ name: e.label, identifier: [] }, { monitor: e.monitor });
  const hasCensus = Boolean(censusOf(e));
  const dataTabs = [hasCensus && ['census', 'Census'], subPlaces.length && ['places', 'Places'], subFacilities.length && ['facilities', 'Facilities']].filter(Boolean);
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${dataTabs.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}${related.map((x) => `<a href="#${esc(x.home.id)}">${esc(x.home.label)}</a>`).join('')}${seats.length ? '<a href="#people">People</a>' : ''}<a href="#data">Data</a></nav>`;
  const dashParts = [];
  dashParts.push(...appDashParts(related));
  dashParts.push(censusDash(e));
  if (inDistricts.length) dashParts.push(`<section class="org-dash" aria-labelledby="dash-districts"><h2 id="dash-districts">${inDistricts.length > 1 ? 'Districts' : 'District'}</h2>${dashCards(inDistricts.map((d) => ({ name: d.e.label, e: d.e })), () => ICON_MAP_PIN, (x) => rel('places', placeUrl(x.e)))}</section>`);
  dashParts.push(placeDash('places', 'Places', subPlaces, 'places'), placeDash('facilities', 'Facilities', subFacilities, 'places'));
  if (seats.length) dashParts.push(`<section class="org-dash" aria-labelledby="dash-people"><h2 id="dash-people">People</h2><div class="docs-grid docs-grid--3">${seats.map((x) => { const person = personById.get(x.member['@id']); return `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_USER}</svg></span><h3>${person ? `<a href="${rel('places', personUrl(person))}">${esc(person.name)}</a>` : esc(x.roleName)}</h3><p>${esc(x.roleName)}</p></article>`; }).join('')}</div>${more('people', 'People')}</section>`);
  const dashboard = `<div id="dashboard" data-tab-section="dashboard" data-no-copy><div class="org-dashboard">${dashParts.join('')}</div></div>`;
  const ids = (r.identifier || []).map((i) => `<tr><td>${esc(SCHEME_LABEL[i.propertyID] || i.propertyID)}</td><td><code>${esc(i.value)}</code></td><td><code>${esc(i.propertyID)}</code></td></tr>`).join('');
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
    (seats.length ? `<section class="section" id="people" data-tab-section="people" aria-labelledby="people-heading" hidden><h2 id="people-heading">People</h2><ul class="search-results-list" aria-label="People">${seats.map(seatCard).join('')}</ul></section>` : '') +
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
// A project card's title is an h2 on the index (under the page's h1) and an h3 in a tab.
const projectCard = (x, from, tag = 'h2') => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_TIMELINE}</svg></span><${tag}><a href="${rel(from, projectUrl(x))}">${esc(x.name)}</a></${tag}></article>`;

function projectsIndex() {
  const csvs = [{ id: 'table', label: 'projects', rows: [['Name', 'Marin Mentions', 'Marin Links'], ...projects.map((x) => [x.name, x.mentions ? 'Yes' : '', x.links ? x.links.code : ''])] }];
  const body = `<section class="hero"><h1>Projects</h1><p class="lede">The projects of the County of Marin.</p>${actions('projects', '#main', false, csvs)}</section>` +
    `<section class="docs-grid" aria-label="Projects">${projects.map((x) => projectCard(x, 'projects')).join('')}</section>` + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell('Projects', 'The projects of the County of Marin.', body);
}

function projectPage(x) {
  const related = relatedLinks({ name: x.name, identifier: [] }, { monitor: x.mentions ? 'project-' + x.id : null });
  const engage = engageFor('project', x.id);
  const owner = x.owner && byId.get(x.owner);
  const facts = [row('Type', esc(kindLabel('project'))), row('Name', esc(x.name))];
  if (owner) facts.push(row('Run by', `<a href="${rel('projects', urlOf(owner))}">${esc(owner.name)}</a>`));
  if (x.links) facts.push(row('Campaign code (Marin Links)', `<code>${esc(x.links.code)}</code>`));
  const tabNav = `<nav id="app-nav" class="org-tabs" aria-label="Sections"><a href="#dashboard">Dashboard</a><a href="#about">About</a>${engage.length ? '<a href="#engage">Engage</a>' : ''}${related.map((r) => `<a href="#${esc(r.home.id)}">${esc(r.home.label)}</a>`).join('')}<a href="#data">Data</a></nav>`;
  const ownerDash = owner ? `<section class="org-dash" aria-labelledby="dash-owner"><h2 id="dash-owner">Run by</h2>${dashCards([owner], iconFor, (o) => rel('projects', urlOf(o)))}</section>` : '';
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
  return shell(x.name, `${x.name}, a project of the County of Marin.`, content);
}

// ---- People: a page for each person in marin-data, with their post when they hold one ----
const recordCode = (r) => identOf(r, 'gs:local') || slugOf(r['@id']);
const personUrl = (p) => `people/${recordCode(p)}.html`;
const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
const rolesOf = (p) => roles.filter((r) => r.member && r.member['@id'] === p['@id']);
const roleLine = (p) => rolesOf(p).map((r) => r.roleName).join('; ');
const personCard = (p, from, tag) => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_USER}</svg></span><${tag}><a href="${rel(from, personUrl(p))}">${esc(p.name)}</a></${tag}>${roleLine(p) ? `<p>${esc(roleLine(p))}</p>` : ''}</article>`;
// What a person or an event is, beside its monitor in Mentions: its ids, record and source.
function recordData(r, file, label) {
  const ids = (r.identifier || []).map((i) => `<tr><td>${esc(SCHEME_LABEL[i.propertyID] || i.propertyID)}</td><td><code>${esc(i.value)}</code></td><td><code>${esc(i.propertyID)}</code></td></tr>`).join('');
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
  const list = [...people].sort(byName);
  const label = kindLabel('person', true);
  const csvs = [{ id: 'table', label: 'people', rows: [['Name', 'Post'], ...list.map((p) => [p.name, roleLine(p)])] }];
  const body = `<section class="hero"><h1>${esc(label)}</h1><p class="lede">The people of the County of Marin.</p>${actions('people', '#main', false, csvs)}</section>` +
    `<section class="docs-grid" aria-label="${esc(label)}">${list.map((p) => personCard(p, 'people', 'h2')).join('')}</section>` + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell(label, 'The people of the County of Marin.', body);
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
  const extraDash = districts.length ? `<section class="org-dash" aria-labelledby="dash-district"><h2 id="dash-district">District</h2>${dashCards(districts.map((d) => ({ name: d.label, e: d })), () => ICON_MAP_PIN, (x) => rel('people', placeUrl(x.e)))}</section>` : '';
  return shell(p.name, roleLine(p) ? `${p.name}, ${roleLine(p)}.` : `${p.name}, a person of the County of Marin.`, recordPage({ r: p, file: 'people.jsonld', kind: 'person', facts, extraDash }));
}

// ---- Events: a page for each event in marin-data ----
const eventUrl = (x) => `events/${recordCode(x)}.html`;
function eventsIndex() {
  const list = [...events].sort(byName);
  const label = kindLabel('event', true);
  const csvs = [{ id: 'table', label: 'events', rows: [['Name', 'Also known as'], ...list.map((x) => [x.name, (x.alternateName || []).join('; ')])] }];
  const body = `<section class="hero"><h1>${esc(label)}</h1><p class="lede">The events of the County of Marin.</p>${actions('events', '#main', false, csvs)}</section>` +
    `<section class="docs-grid" aria-label="${esc(label)}">${list.map((x) => `<article class="app-card app-card--secondary"><span class="app-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON_CALENDAR}</svg></span><h2><a href="${rel('events', eventUrl(x))}">${esc(x.name)}</a></h2></article>`).join('')}</section>` + jsonBlock(null, '../organization/page-data.js', csvs);
  return shell(label, 'The events of the County of Marin.', body);
}
function eventPage(x) {
  const facts = [row('Type', esc(kindLabel('event')))];
  if (x.alternateName && x.alternateName.length) facts.push(row('Also known as', x.alternateName.map(esc).join(', ')));
  return shell(x.name, `${x.name}, an event in Marin County.`, recordPage({ r: x, file: 'events.jsonld', kind: 'event', facts }));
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
for (const p of people) fs.writeFileSync(path.join(ROOT, personUrl(p)), personPage(p));
fs.writeFileSync(path.join(EVENTS, 'index.html'), eventsIndex());
for (const x of events) fs.writeFileSync(path.join(ROOT, eventUrl(x)), eventPage(x));
const programSlugs = new Set();
for (const p of programs) {
  const s = slugOf(p['@id']);
  if (programSlugs.has(s)) throw new Error('Two programs share the page name ' + s);
  programSlugs.add(s);
  fs.writeFileSync(path.join(PROGRAMS, s + '.html'), programPage(p));
}
console.log(`Wrote organization/index.html, ${orgs.length - areas.length} organization pages, ${areas.length} service areas, ${programs.length} programs, ${places.length} places, ${projects.length} projects, ${people.length} people and ${events.length} events.`);

// Every page carries the content and referrer policy from security.json; write it onto the pages just built.
require('child_process').execFileSync('python3', [require('path').join(__dirname, 'sync-security-meta.py'), '--write'], { stdio: 'inherit' });
