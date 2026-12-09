// The formats Marin Pulse adds to the shell's action buttons (<marin-actions data-page-formats>, written by scripts/page-actions.js):
//   data-json   the page's JSON-LD (<script type="application/ld+json" id="page-data">, or id="page-data-TAB" on a page with tabs),
//               offered in Copy and Download
//   data-csvs   [{ id, label, tab, file }]: a CSV of the rows in <script type="application/json" id="csv-ID">, offered in Download
//   data-tabs   { content, json }: on a page with tabs the group follows the tab that is open. It copies and downloads that tab,
//               is named for it (cda-programs.md), and offers only what it has: Text, HTML and Markdown where the tab has
//               text, JSON where it has data, a CSV only on its own tab. The Dashboard offers Share, Bookmark and Print only.
// The shell draws the buttons and says what happened; a CSV starts with a byte-order mark so Excel reads it.
(() => {
  const openTab = () => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    const inside = id ? document.getElementById(id)?.closest("[data-tab-section]") : null;
    return (inside || document.querySelector("[data-tab-section]"))?.dataset.tabSection || "";
  };
  const parse = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
  // One cell: plain characters, quoted when it holds a comma, quote or line break, and a leading = + - @ made harmless.
  const cell = (value) => {
    if (value == null) return "";
    if (typeof value === "number") return String(value);
    let text = window.marinCleanText ? window.marinCleanText(String(value)) : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csvOf = (id) => {
    const holder = document.getElementById(`csv-${id}`);
    if (!holder) throw new Error(`No rows for the CSV ${id}.`);
    return JSON.parse(holder.textContent).map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
  };

  const wire = (group) => {
    const base = group.getAttribute("file-name") || "page";
    const csvs = parse(group.dataset.csvs || "[]", []);
    const tabs = group.dataset.tabs ? parse(group.dataset.tabs, null) : null;
    const hasJson = group.hasAttribute("data-json");
    const sync = () => {
      const tab = tabs ? openTab() : "";
      const fileName = tabs ? `${base}-${tab}` : base;
      const json = () => {
        const holder = document.getElementById(`page-data-${tab}`) || document.getElementById("page-data");
        if (!holder) throw new Error("This page has no JSON-LD.");
        return JSON.stringify(JSON.parse(holder.textContent), null, 2);
      };
      const content = !tabs || tabs.content.includes(tab);
      const withJson = hasJson && (!tabs || tabs.json.includes(tab));
      const shown = csvs.filter((c) => !tabs || (c.tab || "") === tab);
      const formats = {};
      const copy = content ? ["text", "html", "markdown"] : [];
      const download = [...copy];
      if (withJson) { formats.json = json; copy.push("json"); }
      shown.forEach((c) => {
        // A table with its own file name (a table on the page, not the page) is saved under that name.
        const own = c.file || (c.id === "table" || fileName === c.id || fileName.endsWith(`-${c.id}`) ? fileName : `${fileName}-${c.id}`);
        if (shown.length === 1) formats.csv = { label: "CSV", as: "csv", fileName: own, make: () => csvOf(c.id) };
        else formats[`csv-${c.id}`] = { label: `CSV, ${c.label}`, as: "csv", fileName: own, make: () => csvOf(c.id) };
        download.push(shown.length === 1 ? "csv" : `csv-${c.id}`);
      });
      // CSV, then JSON: the standard order for data.
      if (withJson) download.push("json");
      // A table's group keeps the shell's own formats for a table; its CSV is the table's rows as the data has them.
      const options = group.getAttribute("context") === "table" ? { formats, fileName } : { formats, copy, download, fileName };
      if (tabs) options.for = document.getElementById(tab) || null;
      window.marinActions(group, options);
    };
    sync();
    if (tabs) window.addEventListener("hashchange", sync);
  };

  const start = () => document.querySelectorAll("marin-actions[data-page-formats]").forEach(wire);
  if (typeof window.marinActions === "function") start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();

// Charts: a chart's own group (<marin-actions context="chart" data-chart-actions>, see chartActions in scripts/page-actions.js):
// Copy as an image or as its title and summary, Download as a PNG named "{page} - {chart title} - {date}". The shell adds the
// chart's data: Copy Markdown and JSON, Download CSV and JSON, under the same name. The card's
// background goes behind the chart, so light text in dark mode stays readable on a white page or slide.
(() => {
  const dateText = () => new Date().toLocaleString([], { month: "short", day: "numeric", year: "numeric" });
  const canvasOf = (group) => {
    const canvas = group.closest(".chart-block")?.querySelector("canvas");
    if (!canvas || !window.Chart || !window.Chart.getChart(canvas)) throw new Error("The chart is not drawn yet.");
    return canvas;
  };
  const titleOf = (group) => group.closest(".chart-block")?.querySelector("[data-chart-title]")?.dataset.chartTitle
    || group.closest(".chart-block")?.querySelector("h3")?.textContent.trim() || "Chart";
  const png = (group) => new Promise((resolve) => {
    const canvas = canvasOf(group);
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const context = out.getContext("2d");
    context.fillStyle = getComputedStyle(canvas.closest(".app-card") || document.body).backgroundColor;
    context.fillRect(0, 0, out.width, out.height);
    context.drawImage(canvas, 0, 0);
    out.toBlob(resolve, "image/png");
  });
  const text = (group) => {
    const title = titleOf(group);
    const label = canvasOf(group).getAttribute("aria-label") || "";
    const summary = label.startsWith(`${title}.`) ? label.slice(title.length + 1).trim() : "";
    return [title, summary].filter(Boolean).join("\n");
  };
  const start = () => document.querySelectorAll("marin-actions[data-chart-actions]").forEach((group) => {
    window.marinActions(group, {
      item: titleOf(group),
      fileName: `${document.title.split(" | ")[0]} - ${titleOf(group)} - ${dateText()}`,
      formats: { image: () => png(group), png: () => png(group), text: () => text(group) },
    });
  });
  if (typeof window.marinActions === "function") start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
