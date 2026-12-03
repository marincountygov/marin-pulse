// Reads the budget lines (schemaGov JSON-LD) and builds the Budget tab of an organization, a service area
// and a program: the latest budget only. Used by build-organization.js. The full budget is in marin-budget.
//
// The figures are whole dollars exactly as the budget book prints them. Revenues are positive.
// Net County cost and FTE are the book's own printed values (source/budget-display.json),
// because schemaGov has no property for them.

const fs = require('fs');
const { actions, chartActions } = require('./page-actions');
const path = require('path');

// The budget data is read from marin-data (next to this repository). The Budget pages themselves are in Marin Budget.
let DIR = process.env.MARIN_DATA_OUTPUT || path.join(__dirname, '..', '..', 'marin-data', 'output');
const FILES = ['budgets.jsonld', 'budget-lines.jsonld', path.join('source', 'budget-display.json')];
const BUDGET_SITE = 'https://marincountygov.github.io/marin-budget/';
const BUDGET_LINES_URL = BUDGET_SITE + 'budget/data/budget-lines.jsonld';

const bd_fte = (v) => v.toFixed(2);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Read from another folder of marin-data output instead of the default.
const useData = (dir) => { DIR = path.resolve(dir); };
const dataDir = () => DIR;

// The column headings are the book's own. The final edition still prints FY 2026-27 as "Proposed".
const YEARS = [
  { key: 'fy2024-25-executed', label: 'FY 2024-25 Actuals' },
  { key: 'fy2025-26-approved', label: 'FY 2025-26 Approved' },
  { key: 'fy2026-27-approved', label: 'FY 2026-27 Proposed' },
];
const LATEST = YEARS[2].key;

function load() {
  if (!FILES.every((f) => fs.existsSync(path.join(DIR, f)))) return null;
  const graph = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))['@graph'];
  const lines = graph('budget-lines.jsonld');
  const display = JSON.parse(fs.readFileSync(path.join(DIR, 'source', 'budget-display.json'), 'utf8'));
  const byId = new Map(lines.map((l) => [l['@id'], l]));
  // budget key -> organization id -> tail of the line id -> line
  const idx = new Map();
  for (const l of lines) {
    const m = l['@id'].match(/budget-line\/([^/]+)\/([^/]+)\/(.+)$/);
    const org = l.administrativeClassification && l.administrativeClassification['@id'];
    if (!org) continue;
    const b = idx.get(m[1]) || idx.set(m[1], new Map()).get(m[1]);
    const o = b.get(org) || b.set(org, new Map()).get(org);
    o.set(m[3], l);
  }
  // program id -> its lines (the Program Overview rows that are that program)
  const byProgram = new Map();
  for (const l of lines) if (l.program) (byProgram.get(l.program['@id']) || byProgram.set(l.program['@id'], []).get(l.program['@id'])).push(l);
  const fundFile = path.join(DIR, 'funds.jsonld');
  const funds = fs.existsSync(fundFile) ? graph('funds.jsonld') : [];
  return { lines, byId, idx, byProgram, funds, fundById: new Map(funds.map((f) => [f['@id'], f])), display };
}

// The lines an organization has, with the lines they are made of, for the JSON on its page.
function linesFor(data, orgId) {
  if (!data) return [];
  const out = new Map();
  for (const l of data.lines) {
    if (!l.administrativeClassification || l.administrativeClassification['@id'] !== orgId) continue;
    out.set(l['@id'], l);
    for (const p of l.hasPart || []) out.set(p['@id'], data.byId.get(p['@id']));
  }
  return [...out.values()];
}

const money = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US');
const inMillions = (n) => '$' + (n / 1e6).toFixed(1) + ' million';
const millions = (n) => '$' + (n / 1e6).toFixed(1) + 'M';
const num = (v, text) => `<td class="budget-table__num">${v == null ? '<span aria-label="No figure">–</span>' : text}</td>`;
const fteText = (v) => (v == null ? '' : v.toFixed(2));

// The text of one table cell, as a figure where it is one: "$1,234" is 1234, "−$5" is -5, "No figure" is empty.
const cellText = (html) => {
  if (/aria-label="No figure"/.test(html)) return '';
  // The cell's text: what is between the tags, with the entities the page writes turned back into characters in one pass.
  const entities = { lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };
  const t = html.split(/<[^>]*>/).join('').replace(/&(lt|gt|quot|#39|amp);/g, (_, name) => entities[name]).replace(/\s+/g, ' ').trim();
  const m = t.match(/^(−)?\$([\d,]+(?:\.\d+)?)$/);
  return m ? (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')) : t;
};
const tableRows = (head, bodyRows, foot) => [head, ...[...bodyRows, ...(foot ? [foot] : [])].flatMap((h) => [...h.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gs)].map((r) => [...r[1].matchAll(/<t[hd]\b([^>]*)>(.*?)<\/t[hd]>/gs)].flatMap((c) => [cellText(c[2]), ...Array(Number((c[1].match(/colspan="(\d+)"/) || [0, 1])[1]) - 1).fill('')])))];
const tableId = (caption, body) => {
  let h = 5381;
  for (const c of body) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return caption.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) + '-' + h.toString(36).slice(0, 4);
};
// Every table has its own Copy and Download buttons, scoped to the table: Copy as text, HTML or Markdown; Download as the same, or a CSV.
// The CSV is read from the table, so it always matches what is on the page.
const table = (caption, head, bodyRows, foot = '') => {
  const markup = `<table class="budget-table"><caption>${esc(caption)}</caption>` +
    `<thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="budget-table__num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody>${foot}</table>`;
  const id = tableId(caption, markup);
  return `<div class="table-block" id="${id}">${actions(id, `#${id} .table-scroll`, false, [{ id, file: id.replace(/-[a-z0-9]{1,4}$/, '') }], null, false)}` +
    `<div class="table-scroll" role="region" tabindex="0" aria-label="${esc(caption)}">${markup}</div>` +
    `<script type="application/json" id="csv-${id}">${JSON.stringify(tableRows(head, bodyRows, foot)).replace(/</g, '\\u003c')}</script></div>`;
};

// A chart of amounts the page holds: the figures sit in the page, so the chart and the table beside it agree.
// The shell draws it (data-chart, data-inline; marin-ui docs/components.md, "Charts").
// `spec.summary` is the sentence a screen reader hears after the title, written from the same figures.
// A single series of bars is drawn largest first.
// Service areas, departments and other bodies run A to Z, so their charts keep the order they are given (`keepOrder`).
const byName = (a, b) => String(a).localeCompare(String(b), 'en', { sensitivity: 'base', numeric: true });
const sortedBars = (kind, spec) => {
  if (kind !== 'bars' || spec.series.length !== 1 || spec.keepOrder) return spec;
  const order = spec.labels.map((_, i) => i).sort((a, b) => (spec.series[0].values[b] || 0) - (spec.series[0].values[a] || 0));
  return { ...spec, labels: order.map((i) => spec.labels[i]), series: [{ ...spec.series[0], values: order.map((i) => spec.series[0].values[i]) }] };
};
const chart = (id, title, kind, rawSpec, stacked = false, lib = '../vendor/chart.min.js') => { const { keepOrder, ...spec } = sortedBars(kind, rawSpec); return (
  `<div class="chart-block">${chartActions(id)}` +
  `<script type="application/json" id="${id}-data">${JSON.stringify({ format: 'currency', ...spec }).replace(/</g, '\\u003c')}</script>` +
  `<div data-chart data-inline="${id}-data" data-chart-lib="${lib}" data-chart-title="${esc(title)}" data-kind="${kind}"${stacked ? ' data-stacked' : ''}></div></div>`); };
const charts = (...items) => `<div class="mm-stats-grid">${items.join('')}</div>`;

const kpi = (label, value) => `<div class="mm-stats-kpi"><p class="app-help-text">${esc(label)}</p><p class="mm-stats-kpi__value">${esc(value)}</p></div>`;

// The lines for one organization in one budget, by kind.
function figures(data, orgId, bkey) {
  const o = (data.idx.get(bkey) || new Map()).get(orgId);
  if (!o) return null;
  const parts = (tail) => {
    const total = o.get(tail);
    return total ? (total.hasPart || []).map((p) => data.byId.get(p['@id'])).filter(Boolean) : [];
  };
  const expTotal = o.get('expenditure-total-department-page') || o.get('expenditure-total');
  const revTotal = o.get('revenue-total');
  return {
    expTotal, revTotal,
    row: o.get('expenditure-total'), // the service-area table row, when there is one
    expTypes: expTotal ? (expTotal.hasPart || []).map((p) => data.byId.get(p['@id'])).filter(Boolean) : [],
    revTypes: revTotal ? parts('revenue-total') : [],
  };
}
// FTE as the book prints it for this body. A department with no row of its own (Health and Human Services,
// whose rows are its divisions) takes its service area's figure when the two spend the same amount.
function fteFor(data, org, parent) {
  const disp = (data.display.organizations || {});
  if (disp[org['@id']] && disp[org['@id']].sa) return disp[org['@id']].sa.fte_fy2026_27;
  const mine = figures(data, org['@id'], LATEST);
  const theirs = parent && figures(data, parent['@id'], LATEST);
  const area = parent && disp[parent['@id']] && disp[parent['@id']].sa;
  return mine && theirs && area && val(mine.expTotal) === val(theirs.expTotal) ? area.fte_fy2026_27 : null;
}
const label = (line) => line.name.split(': ')[0];
const val = (line) => (line ? line.amount.value : null);

// Where a department's money goes by type, FY 2026-27: the first chart on its Dashboard.
function organizationTypeChart(data, org) {
  if (!data) return '';
  const now = figures(data, org['@id'], LATEST);
  if (!now || !now.expTypes.length) return '';
  const names = now.expTypes.map(label);
  const values = now.expTypes.map((l) => val(l) || 0);
  const top = values.indexOf(Math.max(...values));
  return charts(chart('dash-chart-types', 'Expenditures by type, FY 2026-27', 'bars', { labels: names, series: [{ name: 'FY 2026-27 Proposed', values }],
    summary: `${names[top]} is the largest type at ${inMillions(values[top])} in FY 2026-27.` }));
}

// The four key numbers, on their own, for a department's Dashboard.
function organizationKpis(data, org, parent) {
  if (!data) return '';
  const now = figures(data, org['@id'], LATEST);
  if (!now || !now.expTotal) return '';
  const disp = (data.display.organizations || {})[org['@id']] || {};
  const ncc = (disp.department || {})['Net County Cost'];
  const fte = fteFor(data, org, parent);
  const k = [kpi('Expenditures, FY 2026-27', millions(val(now.expTotal)))];
  if (now.revTotal) k.push(kpi('Revenues, FY 2026-27', millions(val(now.revTotal))));
  if (ncc) k.push(kpi('Net County cost, FY 2026-27', millions(ncc.fy2026_27)));
  if (fte != null) k.push(kpi('Full-time equivalent staff', bd_fte(fte)));
  return `<div class="mm-stats-kpis">${k.join('')}</div>`;
}

function organizationCsvs(data, org) {
  // The rows of the Budget tab's table, for its CSV: revenues and expenditures by type in the latest budget.
  if (!data) return [];
  const now = figures(data, org['@id'], LATEST);
  if (!now || !now.expTypes.length) return [];
  const year = YEARS.find((y) => y.key === LATEST).label;
  const disp = (data.display.organizations || {})[org['@id']] || {};
  const ncc = (disp.department || {})['Net County Cost'];
  const rows = [['Section', 'Line', year]];
  for (const [section, kind, total, totalLabel] of [['Revenues', 'revTypes', 'revTotal', 'Total revenues'], ['Expenditures', 'expTypes', 'expTotal', 'Total expenditures']]) {
    if (!now[total]) continue;
    for (const l of now[kind]) rows.push([section, label(l), val(l)]);
    rows.push([section, totalLabel, val(now[total])]);
  }
  if (ncc) rows.push(['Net County cost', 'Net County cost', ncc.fy2026_27]);
  return [{ id: 'budget', label: 'budget by type', rows }];
}


// ---- Programs: the Program Overview rows that are one program --------------------------------------
// A row is a book program label in one fund group. Amounts are by year: expenditures and revenues from the lines,
// net County cost from the book's own printed column (source/budget-display.json).
const KEYS = { fy2025_26: 'fy2025-26-approved', fy2026_27: 'fy2026-27-approved' };
function programRows(data, programId) {
  if (!data) return [];
  const rows = new Map();
  for (const l of data.byProgram.get(programId) || []) {
    const key = `${l.programClassification}|${l.fundSource}`;
    const r = rows.get(key) || { label: l.programClassification, group: l.fundSource, fund: l.fund && l.fund['@id'], exp: {}, rev: {}, ncc: {} };
    const bkey = l.budget['@id'].split('/').pop();
    (l.direction === 'expenditure' ? r.exp : r.rev)[bkey] = l.amount.value;
    rows.set(key, r);
  }
  // Rows that have no line at all (both years zero) are not shown. Net County cost comes from the book's column.
  for (const d of data.display.programRows || []) {
    if (d.program !== programId) continue;
    const r = rows.get(`${d.label}|${d.fundGroup}`);
    if (r) r.ncc = { [KEYS.fy2025_26]: d.ncc_fy2025_26, [KEYS.fy2026_27]: d.ncc_fy2026_27 };
  }
  return [...rows.values()];
}
const sumBy = (rows, kind, bkey) => rows.reduce((n, r) => n + (r[kind][bkey] || 0), 0);

// A program's key numbers, for its Dashboard.
function programKpis(data, program) {
  const rows = programRows(data, program['@id']);
  if (!rows.length) return '';
  const b = KEYS.fy2026_27;
  const k = [kpi('Expenditures, FY 2026-27', money(sumBy(rows, 'exp', b)))];
  if (sumBy(rows, 'rev', b)) k.push(kpi('Revenues, FY 2026-27', money(sumBy(rows, 'rev', b))));
  k.push(kpi('Net County cost, FY 2026-27', money(sumBy(rows, 'ncc', b))));
  return `<div class="mm-stats-kpis">${k.join('')}</div>`;
}

// The rows of a program's fund-group table, for its CSV: the latest budget only.
function programCsv(data, program) {
  const rows = programRows(data, program['@id']);
  if (!rows.length) return null;
  const b = KEYS.fy2026_27;
  const year = YEARS.find((y) => y.key === LATEST).label;
  const get = (r, kind) => (r[kind][b] === undefined ? 0 : r[kind][b]);
  return [['Fund group', `Expenditures ${year}`, `Revenues ${year}`, `Net County cost ${year}`], ...rows.map((r) => [r.group, get(r, 'exp'), get(r, 'rev'), get(r, 'ncc')])];
}

// Where a program's money goes, by fund group, in the latest budget: on its Dashboard and its Budget tab.
function programChart(data, program, id) {
  const rows = programRows(data, program['@id']);
  if (!rows.length) return '';
  const b = KEYS.fy2026_27;
  const year = YEARS.find((y) => y.key === LATEST).label;
  const top = [...rows].sort((x, y) => (y.exp[b] || 0) - (x.exp[b] || 0))[0];
  return chart(id, `Expenditures by fund group, ${year}`, 'bars', { labels: rows.map((r) => r.group), series: [{ name: year, values: rows.map((r) => r.exp[b] || 0) }],
    summary: `${rows.length === 1 ? top.group : top.group + ' is the largest fund group'} at ${inMillions(top.exp[b] || 0)} in ${year}.` });
}

// A program's Budget tab: the latest budget only. Its key numbers, its fund groups, then the link to Marin Budget.
function programBudget(data, program, name, fundHref, link) {
  const rows = programRows(data, program['@id']);
  if (!rows.length) return '';
  const b = KEYS.fy2026_27;
  const year = YEARS.find((y) => y.key === LATEST).label;
  const fmt = (v) => num(v === undefined ? 0 : v, money(v === undefined ? 0 : v));
  const body = rows.map((r) => `<tr><th scope="row">${r.fund && fundHref && fundHref(r.fund) ? `<a href="${fundHref(r.fund)}">${esc(r.group)}</a>` : esc(r.group)}</th>${fmt(r.exp[b])}${fmt(r.rev[b])}${fmt(r.ncc[b])}</tr>`);
  const total = `<tfoot><tr class="budget-table__total"><th scope="row">All fund groups</th>${['exp', 'rev', 'ncc'].map((kind) => num(sumBy(rows, kind, b), money(sumBy(rows, kind, b)))).join('')}</tr></tfoot>`;
  const topRev = [...rows].sort((x, y) => (y.rev[b] || 0) - (x.rev[b] || 0))[0];
  const both = chart('program-chart-revenues', `Expenditures, revenues and net County cost by fund group, ${year}`, 'columns', { labels: rows.map((r) => r.group),
    series: [['Expenditures', 'exp'], ['Revenues', 'rev'], ['Net County cost', 'ncc']].map(([n, kind]) => ({ name: n, values: rows.map((r) => r[kind][b] || 0) })),
    summary: `${topRev.group} brings in the most revenue, ${inMillions(topRev.rev[b] || 0)} in ${year}.` });
  return `<section class="section" id="budget" data-tab-section="budget" aria-labelledby="budget-heading" hidden><h2 id="budget-heading">Budget</h2>${programKpis(data, program)}` +
    `<h3 id="budget-by-fund">Fund groups</h3>${charts(programChart(data, program, 'program-chart-groups'), both)}` +
    table(`Budget by fund group, ${year}`, ['Fund group', 'Expenditures', 'Revenues', 'Net County cost'], body, total) +
    (link || '') + `</section>`;
}

// ---- A service area: its departments in the latest budget ---------------------------------------------
function areaBudget(data, area, { orgById, orgHref }) {
  const total = (data.idx.get(LATEST).get(area['@id']) || new Map()).get('expenditure-total');
  if (!total) return null;
  const year = YEARS.find((y) => y.key === LATEST).label;
  const kids = (total.hasPart || []).map((p) => data.byId.get(p['@id'])).sort((x, y) => byName(x.name, y.name));
  // A department's line of a kind: from its own record, or (a row the book gives no record) from the line's address.
  const lineOf = (k, o, tail) => (o ? (data.idx.get(LATEST).get(o['@id']) || new Map()).get(tail) : data.lines.find((l) => l['@id'].endsWith(`/${LATEST}/${k['@id'].split('/').slice(-2)[0]}/${tail}`)));
  const depts = kids.map((k) => {
    const o = k.administrativeClassification && orgById.get(k.administrativeClassification['@id']);
    const d = (data.display.organizations || {})[o ? o['@id'] : k.name];
    return { k, o, name: o ? o.name : k.name, exp: val(lineOf(k, o, 'expenditure-total')), rev: val(lineOf(k, o, 'revenue-total')), fte: d ? d.sa.fte_fy2026_27 : null };
  });
  const shown = depts.filter((x) => x.exp);
  const rows = depts.map((x) => `<tr><th scope="row">${x.o ? `<a href="${orgHref(x.o)}">${esc(x.k.name)}</a>` : esc(x.k.name)}</th>${num(x.exp, money(x.exp))}${num(x.rev, money(x.rev))}${num(x.fte, x.fte == null ? '' : fteText(x.fte))}</tr>`);
  const csvRows = depts.map((x) => [area.name, x.k.name, x.exp, x.rev, x.fte == null ? '' : x.fte]);
  const ad = (data.display.organizations || {})[area['@id']];
  const revSum = depts.some((x) => x.rev != null) ? depts.reduce((n, x) => n + (x.rev || 0), 0) : null;
  csvRows.push([area.name, 'Service area total', val(total), revSum == null ? '' : revSum, ad ? ad.sa.fte_fy2026_27 : '']);
  const foot = `<tfoot><tr class="budget-table__total"><th scope="row">Service area total</th>${num(val(total), money(val(total)))}${num(revSum, revSum == null ? '' : money(revSum))}${num(ad && ad.sa.fte_fy2026_27, ad ? fteText(ad.sa.fte_fy2026_27) : '')}</tr></tfoot>`;
  const top = [...shown].sort((x, y) => y.exp - x.exp)[0];
  const share = (id) => chart(id, `Expenditures by department, ${year}`, 'bars', { keepOrder: true, labels: shown.map((x) => x.name), series: [{ name: year, values: shown.map((x) => x.exp) }],
    summary: `${top.name} is the largest share, ${Math.round((top.exp / val(total)) * 100)}% of ${inMillions(val(total))} in ${year}.` });
  const topRev = [...shown].sort((x, y) => (y.rev || 0) - (x.rev || 0))[0];
  const both = chart(`chart-${slugOfId(area['@id'])}-revenues`, `Revenues and expenditures by department, ${year}`, 'columns', { labels: shown.map((x) => x.name),
    series: [{ name: 'Expenditures', values: shown.map((x) => x.exp) }, { name: 'Revenues', values: shown.map((x) => x.rev || 0) }],
    summary: `${topRev.name} brings in the most revenue, ${inMillions(topRev.rev || 0)} in ${year}.` });
  return {
    total, year, csvRows, ad,
    dashChart: charts(share(`dash-chart-${slugOfId(area['@id'])}`)),
    chart: charts(share(`chart-${slugOfId(area['@id'])}`), both),
    table: table(`Expenditures, ${area.name}, ${year}`, ['', 'Expenditures', 'Revenues', 'FTE'], rows, foot),
  };
}
const slugOfId = (id) => id.split(/[/:]/).pop().replace(/^service-area-/, '');



// The names in the data are title-cased by a program ("Hhs", "Mcera"); a name is shown the way the County writes it.
const fundName = (f) => f.name.replace(/\bHhs\b/g, 'HHS').replace(/\bMcera\b/g, 'MCERA').replace(/\bCdbg\b/g, 'CDBG').replace(/(?<=\w) (And|Or|Of|For|The) /g, (m, w) => ` ${w.toLowerCase()} `);
const fundCode = (f) => ((f.identifier || []).find((i) => i.propertyID === 'local:fund-code') || {}).value || '';
const fundSlug = (f) => `${fundCode(f)}-${fundName(f).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

// A department's (or division's) Budget tab. Returns '' when the book has nothing for it.
function organizationBudget(data, org, parent, link) {
  // The latest budget only: the key numbers, then revenues and expenditures by type, then the link to the agency in Marin Budget.
  if (!data) return '';
  const now = figures(data, org['@id'], LATEST);
  if (!now || !now.expTotal) return '';
  const year = YEARS.find((y) => y.key === LATEST).label;
  const disp = (data.display.organizations || {})[org['@id']] || {};
  const ncc = (disp.department || {})['Net County Cost'];
  const parts = [organizationKpis(data, org, parent)];
  if (now.expTypes.length) {
    const lines = (kind, total, totalLabel) => [...now[kind].map((l) => `<tr><th scope="row">${esc(label(l))}</th>${num(val(l), money(val(l)))}</tr>`),
      `<tr class="budget-table__total"><th scope="row">${esc(totalLabel)}</th>${num(val(now[total]), money(val(now[total])))}</tr>`];
    const rows = [];
    if (now.revTotal) rows.push('<tr class="budget-table__group"><th scope="rowgroup" colspan="2">Revenues</th></tr>', ...lines('revTypes', 'revTotal', 'Total revenues'));
    rows.push('<tr class="budget-table__group"><th scope="rowgroup" colspan="2">Expenditures</th></tr>', ...lines('expTypes', 'expTotal', 'Total expenditures'));
    if (ncc) rows.push(`<tr class="budget-table__total"><th scope="row">Net County cost</th>${num(ncc.fy2026_27, money(ncc.fy2026_27))}</tr>`);
    const names = now.expTypes.map(label);
    const values = now.expTypes.map((l) => val(l) || 0);
    const top = values.indexOf(Math.max(...values));
    // The second chart: where the money comes from by type, or, with no revenues, the totals the book prints.
    const revenueChart = () => {
      if (now.revTypes.length) {
        const rn = now.revTypes.map(label);
        const rv = now.revTypes.map((l) => val(l) || 0);
        const rt = rv.indexOf(Math.max(...rv));
        return chart('budget-chart-revenues', `Revenues by type, ${year}`, 'bars', { labels: rn, series: [{ name: year, values: rv }], summary: `${rn[rt]} is the largest revenue at ${inMillions(rv[rt])} in ${year}.` });
      }
      const t = [['Expenditures', val(now.expTotal)], ...(ncc ? [['Net County cost', ncc.fy2026_27]] : [])];
      return chart('budget-chart-revenues', `Expenditures and net County cost, ${year}`, 'columns', { labels: [year], series: t.map(([n, v]) => ({ name: n, values: [v] })), summary: `Expenditures are ${inMillions(val(now.expTotal))} in ${year}.` });
    };
    parts.push(`<h3 id="budget-by-type">Revenues and expenditures</h3>` +
      charts(chart('budget-chart-types', `Expenditures by type, ${year}`, 'bars', { labels: names, series: [{ name: year, values }], summary: `${names[top]} is the largest type at ${inMillions(values[top])} in ${year}.` }), revenueChart()) +
      table(`Revenues and expenditures, ${year}`, ['', year], rows));
  }
  if (link) parts.push(link);
  return `<section class="section" id="budget" data-tab-section="budget" aria-labelledby="budget-heading" hidden><h2 id="budget-heading">Budget</h2>${parts.join('')}</section>`;
}

module.exports = { programChart, byName, BUDGET_SITE, useData, dataDir, fundName, fundCode, fundSlug, programCsv, programKpis, programRows, programBudget, areaBudget, organizationCsvs, linesFor, chart, charts, organizationKpis, organizationTypeChart, fteFor, fteText, load, organizationBudget, figures, label, val, money, millions, num, table, kpi, esc, YEARS, LATEST };
