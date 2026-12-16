// Other MarinOS sites' addresses, by catalog id, from the catalog copy the App Shell ships (vendor/marinos/sites.json).
// The pages built with them are listed in marin.yml (platform.catalog-built). Build again after installing a shell.
const fs = require('fs');
const path = require('path');

const SITES = new Map(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'marinos', 'sites.json'), 'utf8')).map((s) => [s.id, s.url]));

function site(id) {
  const url = SITES.get(id);
  if (!url) throw new Error(`The MarinOS catalog has no site "${id}". Install the App Shell again or fix the id.`);
  return url;
}

module.exports = { site };
