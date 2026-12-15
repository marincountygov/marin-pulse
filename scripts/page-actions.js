// The action buttons of a page, a table and a chart: the shell's <marin-actions> (App Shell 2.21.0; marin-app-shell
// docs/components.md, "Action buttons"). The shell draws them, does Text, HTML and Markdown, Share, Bookmark and Print, and
// says what happened; organization/page-data.js adds the JSON and the CSVs from what this writes on the group, and, on a
// page with tabs, points it at the tab that is open and offers only what that tab has.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const data = (value) => esc(JSON.stringify(value));

// `scope` is the selector of the content Copy and Download read; on a page with tabs it is replaced by the open tab.
// `json` is whether the page carries its data as JSON-LD; `csvs` is [{ id, label, tab, file }], one for each table.
// `tabs` is { content: [tabs with text to copy], json: [tabs with JSON] }. Without it every format is always offered.
// `page` is false for a table's own group (Copy, Download, Expand).
const actions = (fileName, scope = 'article.content', json = false, csvs = [], tabs = null, page = true) =>
  `<marin-actions context="${page ? 'page' : 'table'}"${scope ? ` for="${esc(scope)}"` : ''} file-name="${esc(fileName)}" data-page-formats` +
  `${page ? '' : ' expand'}${json ? ' data-json' : ''}${csvs.length ? ` data-csvs="${data(csvs.map(({ id, label, tab, file }) => ({ id, label, tab, file })))}"` : ''}${tabs ? ` data-tabs="${data(tabs)}"` : ''}></marin-actions>`;

// A chart's own group, with Copy, Download and Fullscreen: the shell puts it under the chart's heading and makes every format
// from the chart in the same .chart-block (marin-app-shell docs/components.md, "Charts"). organization/page-data.js names the files.
const chartActions = (id) => `<marin-actions context="chart" for=".chart-block" expand=".chart-block" data-chart-actions="${esc(id)}"></marin-actions>`;

// The page's data for the buttons: JSON-LD (the JSON items) and its tables as rows (the CSV items).
//   graph   an array (one JSON for the page), an object { tab: array } (one for each tab), or null (tables only).
//   csvs    [{ id, label, rows }].
// `scriptPath` is how the page reaches page-data.js.
const ld = (id, graph) => `<script type="application/ld+json" id="${id}">${JSON.stringify({ '@context': 'https://schema.govfresh.com/v1/context.jsonld', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;
// The script's address changes when the script does, so a page never runs an older cached copy of it.
const stamp = (scriptPath) => {
  const file = path.join(__dirname, '..', 'organization', 'page-data.js');
  return /organization\/page-data\.js$/.test(scriptPath) && fs.existsSync(file) ? `?v=${crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8)}` : '';
};
const jsonBlock = (graph, scriptPath, csvs = []) =>
  (Array.isArray(graph) ? ld('page-data', graph) : graph ? Object.entries(graph).filter(([, g]) => g && g.length).map(([tab, g]) => ld(`page-data-${tab}`, g)).join('') : '') +
  csvs.map((c) => `<script type="application/json" id="csv-${esc(c.id)}">${JSON.stringify(c.rows).replace(/</g, '\\u003c')}</script>`).join('') +
  `<script src="${esc(scriptPath)}${stamp(scriptPath)}" defer></script>`;

module.exports = { actions, chartActions, jsonBlock };
