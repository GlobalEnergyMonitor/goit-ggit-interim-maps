// Build a map's data files from the CSV or GeoJSON the upstream pipeline publishes.
// Ported from GlobalEnergyMonitor/gem-maps (David Raznick), commit 696e7e6, with changes for the oil and gas
// research maps: exact line geometry, a kept copy of the source for downloads, the source's last-updated
// time in the manifest, and unknown countries as a warning rather than a stop.
//
//   node scripts/prep.mjs <map> [--source path-or-url]   (.geojson/.json = GeoJSON, anything else = CSV)
//
// Writes mapdata/<map>/<release>/{core,detail[,countries]}.facetful plus manifest.json:
//   core     — what the map needs to draw, filter and count: idx, lon/lat, capacity, facet columns,
//              country/region, integer plant id `pid`, accent-folded search columns
//   detail   — the other source columns (minus config.prep.drop) keyed by idx, for table/popups;
//              loaded in the background after the map has drawn
//   outlines — (GeoJSON, with prep.outlines) the source's polygon features, e.g. mine outlines, keyed by
//              plant id and colour value; drawn under the circles, not counted as units
//   countries— (idx, country, region) side table, only when some unit spans several countries: every
//              country of each unit (core keeps the first, which also gives the unit its region)
//   regions  — (idx, region) side table, only when some unit spans several regions
//   lines    — (GeoJSON, with prep.lines) line units' geometry (e.g. pipeline segments), simplified, keyed by
//              idx; such units also get a point on the line as lon/lat, `line` = 1 and a bbox x0,y0,x1,y1
// With prep.startYear, core also gets a numeric `start` year (the start-year chart), unless too few
// started units have one.
// Rows are sorted by config.prep.sortBy (best compression, see spikes/data); idx = row number.
// Needs Node >= 23.6 (imports the map's config.ts directly).
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fold } from '../src/lib/data/fold.ts';

const ROOT = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const slug = args.find(a => !a.startsWith('--'));
const flag = args.find(a => a === '--source' || a === '--csv');
const srcArg = flag ? args[args.indexOf(flag) + 1] : null;
if (!slug) { console.error('usage: node scripts/prep.mjs <map> [--source path-or-url]'); process.exit(2); }

const { config } = await import(join(ROOT, 'trackers', slug, 'config.ts'));
const P = config.prep;
const regions = JSON.parse(readFileSync(join(ROOT, 'src/lib/data/regions.json'), 'utf8'));
const regionOf = new Map(Object.entries(regions).flatMap(([r, cs]) => cs.map(c => [c, r])));

// ---- read ----
// one source, or several GeoJSON files merged into one map (their features in the order listed)
const srcs = [].concat(srcArg ?? P.source);
const read = async src => {
  // in CI, a file of this repo is read from the checkout: raw.githubusercontent.com caches for about 5 minutes,
  // so the build a push starts could otherwise bake in the previous version
  const own = process.env.GITHUB_ACTIONS && src.match(/^https:\/\/raw\.githubusercontent\.com\/GlobalEnergyMonitor\/oil-and-gas-maps\/main\/(.+)$/);
  const local = own ? join(ROOT, own[1]) : /^https?:/.test(src) ? null : src;
  console.log(`reading ${local ?? src}`);
  if (local) return readFileSync(local, 'utf8');
  const r = await fetch(src);
  if (!r.ok) throw new Error(`${r.status} ${src}`);
  return r.text();
};
const texts = [];
for (const s of srcs) texts.push(await read(s));
const src = srcs[0];
const isGeojson = srcs.every(s => /\.(geo)?json(\?|$)/i.test(s));
if (srcs.length > 1 && !isGeojson) throw new Error('several sources must all be GeoJSON');
// several sources: the merged collection stands in for "the source" (it is what a download offers)
const text = srcs.length === 1 ? texts[0]
  : JSON.stringify({ type: 'FeatureCollection', features: texts.flatMap(t => JSON.parse(t).features) });
const outlineFeatures = [];
/** row -> line geometry, for line units */
const lineOf = new Map();
/** row -> polygon geometry, for area units (prep.areas) */
const areaOf = new Map();
/** row -> position of its feature in the source file (downloads pick features by it) */
const srcOf = new Map();
const [header, ...rows] = isGeojson ? parseGeojson(text, outlineFeatures, lineOf, srcOf, areaOf) : parseCsv(text);
if (P.keepSource && !isGeojson) throw new Error('prep.keepSource needs a GeoJSON source');
// derived columns, computed from the source columns of each row
for (const [name, fn] of Object.entries(P.derive ?? {})) {
  if (header.includes(name)) throw new Error(`derived column "${name}" is already a source column`);
  const at = new Map(header.map((h, j) => [h, j]));
  for (const r of rows) {
    // optional: a column only some of a merged map's sources have reads as blank where it is missing
    const get = (c, optional = false) => { const j = at.get(c); if (j === undefined) { if (optional) return ''; throw new Error(`derive ${name}: no column "${c}"`); } return r[j] ?? ''; };
    r.push(String(fn(get) ?? ''));
  }
  header.push(name);
}
const col = name => {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`column "${name}" not in ${isGeojson ? 'GeoJSON properties' : 'CSV'} (have: ${header.join(', ')})`);
  return i;
};
for (const name of [P.lon, P.lat, P.capacity, P.projectId, P.country.field, ...P.core, ...P.sortBy, ...Object.values(P.search).flat()]) col(name);
console.log(`${rows.length} rows, ${header.length} columns`);
if (mojibakeFixed) console.warn(`note: mended ${mojibakeFixed} garbled text value(s) (UTF-8 read as Windows-1252 upstream)`);

// ---- validate ----
const iLon = col(P.lon), iLat = col(P.lat), iCap = col(P.capacity), iPid = col(P.projectId), iCountry = col(P.country.field);
const problems = [];
// a unit that can't be placed (no or impossible coordinates, e.g. lat/lon swapped upstream) is left
// out with a warning rather than stopping the build; anything else is a hard error
const unplaced = [];
for (let n = rows.length - 1; n >= 0; n--) {
  const r = rows[n], lon = +r[iLon], lat = +r[iLat];
  if (r[iLon] === '' || r[iLat] === '' || !(lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90)) {
    unplaced.push(`${r[iPid]} ${JSON.stringify(r[header.indexOf('name')] ?? '')}: lon/lat ${r[iLon]},${r[iLat]}`);
    rows.splice(n, 1);
  }
}
if (unplaced.length) console.warn(`warning: ${unplaced.length} unit(s) left out, coordinates unusable (fix upstream):\n  ${unplaced.reverse().slice(0, 20).join('\n  ')}`);
rows.forEach((r, n) => {
  if (r[iCap] !== '' && !Number.isFinite(+r[iCap])) problems.push(`row ${n + 2}: bad capacity ${r[iCap]}`);
});
// a unit with no project id yet (a GOGET new asset waiting for its GEM id) is a plant of its own
const unnamed = rows.filter(r => r[iPid] === '').length;
if (unnamed) console.warn(`note: ${unnamed} unit(s) have no ${P.projectId}; each is treated as its own project`);
// country names the upstream pipeline split on their hyphen, or misspelt
const NO_REGION = 'Other';
const COUNTRY_FIXES = { 'Timor; Leste': 'Timor-Leste', 'Kazkahstan': 'Kazakhstan' };
const fixCountries = s => Object.entries(COUNTRY_FIXES).reduce((t, [bad, good]) => t.replaceAll(bad, good), s);
// GOGET lists a shared field's countries with commas ("Thailand, Malaysia"). Some country names hold
// commas themselves, so a value is split on commas only when it isn't a country and every piece is one.
const byComma = c => { const parts = c.split(',').map(s => s.trim()).filter(Boolean); return !regionOf.has(c) && parts.length > 1 && parts.every(x => regionOf.has(x)) ? parts : [c]; };
const countriesOf = r => fixCountries(r[iCountry]).split(P.country.sep).map(s => s.trim()).filter(Boolean).flatMap(byComma);
const unknown = new Set(rows.flatMap(countriesOf).filter(c => !regionOf.has(c)));
// the data refreshes daily without anyone watching the build: a new spelling must not stop it
if (unknown.size) console.warn(`warning: countries with no region in src/lib/data/regions.json, filed under "${NO_REGION}": ${[...unknown].join(', ')}`);
if (problems.length) {
  console.error(`${problems.length} problem(s):\n  ` + problems.slice(0, 30).join('\n  '));
  process.exit(1);
}

// ---- start year ----
// the first four-digit year 1800-2100 ('2013-2017' -> 2013, '1970s' -> 1970); anything else is no year
const startYear = (() => {
  if (!P.startYear) return null;
  const iYear = col(P.startYear.field), iStatus = col(config.fields.status);
  const started = new Set(P.startYear.started ?? ['operating', 'retired', 'mothballed', 'idle', 'shut in', 'closed', 'decommissioned']);
  const parse = v => { for (const m of String(v).matchAll(/\d{4}/g)) { const y = +m[0]; if (y >= 1800 && y <= 2100) return y; } return null; };
  const odd = new Map();
  let nStarted = 0, withYear = 0;
  for (const r of rows) {
    const raw = r[iYear].trim(), y = parse(raw);
    if (raw && !/^\d{4}(\.0)?$/.test(raw) || raw && y === null) odd.set(raw, (odd.get(raw) ?? 0) + 1);
    if (started.has(r[iStatus].trim().toLowerCase())) { nStarted++; if (y !== null) withYear++; }
  }
  const coverage = nStarted ? withYear / nStarted : 0, min = P.startYear.minCoverage ?? 0.8;
  if (odd.size) console.warn(`note: ${odd.size} start year value(s) not a plain year (read as ${[...odd.keys()].slice(0, 12).map(v => `${JSON.stringify(v)} -> ${parse(v) ?? 'none'}`).join(', ')}${odd.size > 12 ? ', ...' : ''}); fix upstream`);
  const pct = (100 * coverage).toFixed(1);
  if (coverage < min) {
    console.warn(`warning: only ${pct}% of ${nStarted} started units have a start year (need ${100 * min}%): no start-year chart this release`);
    return null;
  }
  console.log(`start year: ${pct}% of ${nStarted} started units have one`);
  return { iYear, parse, coverage };
})();
if (config.startYear && !P.startYear) console.warn(`note: config.startYear needs prep.startYear in trackers/${slug}/config.ts`);

// ---- sort, ids ----
const sortIdx = P.sortBy.map(col);
rows.sort((a, b) => { for (const i of sortIdx) { const c = a[i] < b[i] ? -1 : a[i] > b[i] ? 1 : 0; if (c) return c; } return 0; });
const pidOf = new Map();
const pid = rows.map(r => { const key = r[iPid] || r; let p = pidOf.get(key); if (p === undefined) pidOf.set(key, p = pidOf.size); return p; });
const multiCountry = rows.some(r => countriesOf(r).length > 1);
const regionsOf = r => [...new Set(countriesOf(r).map(c => regionOf.get(c) ?? NO_REGION))];
const multiRegion = rows.some(r => regionsOf(r).length > 1);
// line units: simplified geometry and its bbox
const lines = P.lines ? rows.map(r => (lineOf.has(r) ? simplifyGeom(lineOf.get(r), P.lines.simplify, P.lines.decimals ?? 5) : null)) : null;
const areaRound = c => (typeof c[0] === 'number' ? [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5] : c.map(areaRound));
const areas = P.areas ? rows.map(r => (areaOf.has(r) ? { type: areaOf.get(r).type, coordinates: areaRound(areaOf.get(r).coordinates) } : null)) : null;
/** units with a shape of their own get `line` (1 a line, 2 an area) and a bbox */
const shaped = Boolean(lines || areas);
const shapeOf = i => (lines?.[i] ? [1, lines[i]] : areas?.[i] ? [2, areas[i]] : null);
const bbox = g => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = c => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
  walk(g.coordinates);
  return [x0, y0, x1, y1];
};

// ---- write CSVs, convert ----
const out = join(ROOT, 'mapdata', slug, config.release);
const tmp = join(out, 'csv');
mkdirSync(tmp, { recursive: true });
const searchCols = Object.entries(P.search).map(([name, cols]) => [name, cols.map(col)]);
const coreSrc = P.core.map(col);
const core = [['idx', 'lon', 'lat', 'capacity', ...P.core, 'country', 'region', 'pid', ...searchCols.map(s => s[0]),
  ...(shaped ? ['line', 'x0', 'y0', 'x1', 'y1'] : []), ...(startYear ? ['start'] : []), ...(P.keepSource ? ['src'] : [])]];
rows.forEach((r, i) => {
  const cs = countriesOf(r);
  core.push([i, r[iLon], r[iLat], r[iCap], ...coreSrc.map(j => r[j]), cs[0] ?? '', cs.length ? (regionOf.get(cs[0]) ?? NO_REGION) : '',
    pid[i], ...searchCols.map(([, js]) => fold(js.map(j => r[j]).filter(Boolean).join(' '))),
    ...(shaped ? (shapeOf(i) ? [shapeOf(i)[0], ...bbox(shapeOf(i)[1])] : [0, r[iLon], r[iLat], r[iLon], r[iLat]]) : []),
    ...(startYear ? [startYear.parse(r[startYear.iYear]) ?? ''] : []), ...(P.keepSource ? [srcOf.get(r)] : [])]);
});
// detail leaves out what core already has; the table joins the two on idx
const inCore = new Set([P.lon, P.lat, P.capacity, ...P.core]);
const keep = header.map((h, j) => [h, j]).filter(([h]) => !P.drop.includes(h) && !inCore.has(h));
const detail = [['idx', ...keep.map(k => k[0])], ...rows.map((r, i) => [i, ...keep.map(([, j]) => r[j])])];
const files = { core, detail };
if (multiCountry) files.countries = [['idx', 'country', 'region'], ...rows.flatMap((r, i) => countriesOf(r).map(c => [i, c, regionOf.get(c) ?? NO_REGION]))];
if (multiRegion) files.regions = [['idx', 'region'], ...rows.flatMap((r, i) => regionsOf(r).map(g => [i, g]))];

const facetful = join(ROOT, 'node_modules/facetful/bin/facetful.mjs');
// compressed copies from an earlier `npm run upload --dry-run` would be served instead of the new files
for (const ext of ['gz', 'br']) for (const f of ['core.facetful', 'detail.facetful', 'countries.facetful', 'regions.facetful', 'outlines.geojson', 'lines.geojson', 'lines-preview.geojson', 'areas.geojson', 'source.geojson', 'manifest.json'])
  if (existsSync(join(out, `${f}.${ext}`))) rmSync(join(out, `${f}.${ext}`));
const manifest = { slug, release: config.release, source: src, rows: rows.length, plants: pidOf.size, multiCountry, multiRegion,
  startYear: startYear ? { coverage: +startYear.coverage.toFixed(3) } : null, built: new Date().toISOString(),
  // several sources: named for the map, and as fresh as the newest of them
  sourceName: srcs.length === 1 ? src.split('?')[0].split('/').pop() : `${slug}_map_latest.geojson`,
  sourceUpdated: (await Promise.all(srcs.map(sourceUpdated))).filter(Boolean).sort().pop() ?? null, files: {} };
for (const [name, table] of Object.entries(files)) {
  const csv = join(tmp, `${name}.csv`), ff = join(out, `${name}.facetful`);
  writeFileSync(csv, toCsv(table));
  execFileSync(process.execPath, [facetful, 'convert', csv, ff], { stdio: 'ignore' });
  const bytes = readFileSync(ff).byteLength;
  manifest.files[name] = { file: `${name}.facetful`, rows: table.length - 1, columns: table[0], bytes };
  console.log(`${name}.facetful  ${table.length - 1} rows  ${(bytes / 2 ** 20).toFixed(1)} MB  [${table[0].join(', ')}]`);
}
rmSync(tmp, { recursive: true });
if (outlineFeatures.length) {
  // polygons belong to a plant that also has a point: draw them under it, filtered with it
  const iColor = col(config.color.field);
  const round = c => (typeof c[0] === 'number' ? [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5] : c.map(round));
  let orphans = 0;
  const features = [];
  // join on projectId, or on prep.outlines.key mapped to the plant id of the points that have it
  const iKey = typeof P.outlines === 'object' ? col(P.outlines.key) : iPid;
  const pidByKey = iKey === iPid ? pidOf : new Map(rows.map((r, i) => [r[iKey], pid[i]]));
  for (const { row, geometry } of outlineFeatures) {
    const p = pidByKey.get(row[iKey]);
    if (p === undefined) { orphans++; continue; }
    features.push({ type: 'Feature', geometry: { type: geometry.type, coordinates: round(geometry.coordinates) }, properties: { pid: p, c: row[iColor] } });
  }
  if (orphans) console.warn(`note: ${orphans} outline(s) have no point with the same ${header[iKey]}; left out`);
  const file = join(out, 'outlines.geojson');
  writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }));
  const bytes = readFileSync(file).byteLength;
  manifest.files.outlines = { file: 'outlines.geojson', rows: features.length, columns: ['pid', 'c'], bytes };
  console.log(`outlines.geojson  ${features.length} polygons  ${(bytes / 2 ** 20).toFixed(1)} MB`);
}
if (Boolean(outlineFeatures.length) !== Boolean(config.data.outlines))
  console.warn(`note: ${outlineFeatures.length ? 'outlines were written; add data.outlines' : 'no outlines; data.outlines is unused'} in trackers/${slug}/config.ts`);
if (lines) {
  const iColor = col(config.color.field), iName = col(config.fields.name);
  const features = [];
  let vertices = 0;
  lines.forEach((g, i) => {
    if (!g) return;
    vertices += JSON.stringify(g.coordinates).split('],[').length;
    const cap = +rows[i][iCap];
    features.push({ type: 'Feature', geometry: g, properties: { i, c: rows[i][iColor], w: cap > 0 ? cap : 0, n: rows[i][iName] } });
  });
  const file = join(out, 'lines.geojson');
  writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }));
  const bytes = readFileSync(file).byteLength;
  manifest.files.lines = { file: 'lines.geojson', rows: features.length, columns: ['i', 'c', 'w', 'n'], bytes };
  console.log(`lines.geojson  ${features.length} lines  ~${vertices} vertices  ${(bytes / 2 ** 20).toFixed(1)} MB`);
  if (P.lines.preview) {
    // a light copy the map draws first, while the full-detail lines above are still on their way
    const light = features.map(f => ({ ...f, geometry: simplifyGeom(lineOf.get(rows[f.properties.i]), P.lines.preview.simplify, P.lines.preview.decimals ?? 4) }));
    const pf = join(out, 'lines-preview.geojson');
    writeFileSync(pf, JSON.stringify({ type: 'FeatureCollection', features: light }));
    const pb = readFileSync(pf).byteLength;
    manifest.files.linesPreview = { file: 'lines-preview.geojson', rows: light.length, columns: ['i', 'c', 'w', 'n'], bytes: pb };
    console.log(`lines-preview.geojson  ${light.length} lines  ${(pb / 2 ** 20).toFixed(1)} MB`);
  }
}
if (areas) {
  const iColor = col(config.color.field);
  const features = [];
  areas.forEach((g, i) => { if (g) features.push({ type: 'Feature', geometry: g, properties: { i, c: rows[i][iColor] } }); });
  const file = join(out, 'areas.geojson');
  writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }));
  const bytes = readFileSync(file).byteLength;
  manifest.files.areas = { file: 'areas.geojson', rows: features.length, columns: ['i', 'c'], bytes };
  console.log(`areas.geojson  ${features.length} areas  ${(bytes / 2 ** 20).toFixed(1)} MB`);
}
if (Boolean(areas) !== Boolean(config.data.areas)) console.warn(`note: ${areas ? 'areas were written; add data.areas' : 'no areas; data.areas is unused'} in trackers/${slug}/config.ts`);
if (P.keepSource) {
  // the exact bytes that were read, so a download matches what the map shows even after upstream moves on
  writeFileSync(join(out, 'source.geojson'), text);
  manifest.files.source = { file: 'source.geojson', rows: srcOf.size, bytes: Buffer.byteLength(text) };
  console.log(`source.geojson  kept for downloads  ${(Buffer.byteLength(text) / 2 ** 20).toFixed(1)} MB`);
}
if (Boolean(lines) !== Boolean(config.data.lines)) console.warn(`note: ${lines ? 'lines were written; add data.lines' : 'no lines; data.lines is unused'} in trackers/${slug}/config.ts`);
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
if (multiRegion !== Boolean(config.data.regions))
  console.warn(`note: ${multiRegion ? 'some units span several regions; add data.regions' : 'no unit spans several regions; data.regions is unused'} in trackers/${slug}/config.ts`);
if (multiCountry !== Boolean(config.data.countries))
  console.warn(`note: ${multiCountry ? 'some units span several countries; add data.countries' : 'no unit spans several countries; data.countries is unused'} in trackers/${slug}/config.ts`);
console.log(`-> ${out}`);

// ---- GeoJSON: a table of the features' properties (columns in first-seen order), all values as text
// like a CSV; lon/lat come from the point geometry when the properties don't have them ----
function parseGeojson(s, outlines, lineOf, srcOf, areaOf) {
  const fc = JSON.parse(s);
  if (fc.type !== 'FeatureCollection') throw new Error('GeoJSON: expected a FeatureCollection');
  // points and lines (prep.lines) are units; polygons are outlines (prep.outlines) of a unit's plant
  const isPoly = f => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon';
  const isLine = f => f.geometry?.type === 'LineString' || f.geometry?.type === 'MultiLineString';
  const other = fc.features.filter(f => f.geometry && f.geometry.type !== 'Point' && !isPoly(f) && !isLine(f));
  if (other.length) throw new Error(`GeoJSON: ${other.length} ${other[0].geometry.type} features; only points, lines and polygons are handled`);
  const polys = fc.features.filter(isPoly);
  if (polys.length && !P.outlines && !P.areas) throw new Error(`GeoJSON: ${polys.length} polygon features; set prep.outlines to draw them as outlines`);
  const nLines = fc.features.filter(isLine).length;
  if (nLines && !P.lines) throw new Error(`GeoJSON: ${nLines} line features; set prep.lines to draw them as lines`);
  const cols = new Map();
  for (const f of fc.features) for (const k of Object.keys(f.properties ?? {})) if (!cols.has(k)) cols.set(k, cols.size);
  for (const k of [P.lon, P.lat]) if (!cols.has(k)) cols.set(k, cols.size);
  const text = v => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : demojibake(String(v)));
  const out = [[...cols.keys()]];
  for (const [at, f] of fc.features.entries()) {
    const row = new Array(cols.size).fill('');
    srcOf.set(row, at);
    if (isPoly(f) && !P.areas) {
      for (const [k, v] of Object.entries(f.properties ?? {})) row[cols.get(k)] = text(v);
      outlines.push({ row, geometry: f.geometry });
      continue;
    }
    for (const [k, v] of Object.entries(f.properties ?? {})) row[cols.get(k)] = text(v);
    if (isLine(f)) lineOf.set(row, f.geometry);
    // prep.areas: a polygon is a unit in its own right (an extraction area shown as its outline), placed at its middle
    if (isPoly(f)) areaOf.set(row, f.geometry);
    const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : isLine(f) ? midpoint(f.geometry) : isPoly(f) ? middle(f.geometry) : null;
    if (c && row[cols.get(P.lon)] === '') row[cols.get(P.lon)] = String(c[0]);
    if (c && row[cols.get(P.lat)] === '') row[cols.get(P.lat)] = String(c[1]);
    out.push(row);
  }
  return out;
}

// ---- when the source last changed ----
// raw.githubusercontent.com sends no Last-Modified header, so ask the GitHub API for the last commit that
// touched the file; a local file gives its modified time. null when it can't be found (the banner then
// shows no time).
async function sourceUpdated(src) {
  const m = src.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
  try {
    if (!m) return /^https?:/.test(src) ? null : statSync(src).mtime.toISOString();
    const [, owner, repo, branch, path] = m;
    const headers = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}&per_page=1`, { headers });
    if (!r.ok) { console.warn(`note: no last-updated time for the source (GitHub API ${r.status})`); return null; }
    const d = new Date((await r.json())[0]?.commit?.committer?.date);
    return isNaN(d) ? null : d.toISOString();
  } catch (e) { console.warn(`note: no last-updated time for the source (${e?.message ?? e})`); return null; }
}

// ---- text ----
// UTF-8 text decoded upstream as Windows-1252 or Latin-1 (e.g. 'TÃ¼rkiye', 'Linyiâ€“Jinan'): re-encode and decode
// again, only where the result is valid UTF-8
function cp1252Chars() { return '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ'; }
var mojibakeFixed; // var: parseGeojson runs before this line
function demojibake(s) {
  if (!/[ÃÂÅÄÆÐÑâ][\u0080-\u02ff\u2000-\u20ff]/.test(s)) return s;
  const bytes = [], CP1252 = cp1252Chars();
  for (const ch of s) {
    const c = ch.codePointAt(0), k = CP1252.indexOf(ch);
    if (c <= 0xff && !(c >= 0x80 && c < 0xa0 && CP1252.includes(ch))) bytes.push(c); // also Latin-1's C1 controls
    else if (k >= 0) bytes.push(0x80 + k);
    else return s;
  }
  try { const t = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); mojibakeFixed = (mojibakeFixed ?? 0) + 1; return t; } catch { return s; }
}

// ---- lines and areas ----
/** the middle of a polygon's box (of the largest part of a MultiPolygon), in degrees */
function middle(g) {
  const parts = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let best = null, bestSize = -1;
  for (const p of parts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of p[0] ?? []) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const size = (x1 - x0) * (y1 - y0);
    if (size > bestSize) { bestSize = size; best = [(x0 + x1) / 2, (y0 + y1) / 2]; }
  }
  return best;
}
/** the point halfway along a line (the longest part of a MultiLineString), in degrees */
function midpoint(g) {
  const len = l => l.reduce((t, p, k) => (k ? t + Math.hypot(p[0] - l[k - 1][0], p[1] - l[k - 1][1]) : 0), 0);
  const parts = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  const l = parts.reduce((a, b) => (len(b) > len(a) ? b : a));
  let half = len(l) / 2;
  for (let k = 1; k < l.length; k++) {
    const d = Math.hypot(l[k][0] - l[k - 1][0], l[k][1] - l[k - 1][1]);
    if (d >= half && d > 0) { const t = half / d; return [l[k - 1][0] + t * (l[k][0] - l[k - 1][0]), l[k - 1][1] + t * (l[k][1] - l[k - 1][1])]; }
    half -= d;
  }
  return l[0];
}
/** Douglas–Peucker with `tol` in degrees (0 drops only points exactly on a straight run), coordinates rounded
 *  to `decimals` places (5 is about 1 m, 6 about 10 cm) */
function simplifyGeom(g, tol, decimals) {
  const k10 = 10 ** decimals;
  const r5 = v => Math.round(v * k10) / k10;
  const line = pts => {
    pts = pts.filter((p, k) => k === 0 || p[0] !== pts[k - 1][0] || p[1] !== pts[k - 1][1]);
    if (pts.length < 3) return pts.map(p => [r5(p[0]), r5(p[1])]);
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
      let far = -1, fd = tol;
      for (let k = a + 1; k < b; k++) {
        const [px, py] = pts[k];
        const d = L ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / L : Math.hypot(px - ax, py - ay);
        if (d > fd) { fd = d; far = k; }
      }
      if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    return pts.filter((_, k) => keep[k]).map(p => [r5(p[0]), r5(p[1])]);
  };
  if (g.type === 'LineString') return { type: 'LineString', coordinates: line(g.coordinates) };
  const parts = g.coordinates.map(line).filter(l => l.length >= 2);
  return parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts };
}

// ---- CSV ----
function parseCsv(s) {
  const out = []; let row = [], f = '', i = 0, q = false;
  if (s.charCodeAt(0) === 0xfeff) i = 1;
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(f); f = ''; out.push(row); row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); out.push(row); }
  return out;
}
function toCsv(table) {
  const cell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return table.map(r => r.map(cell).join(',')).join('\n') + '\n';
}
