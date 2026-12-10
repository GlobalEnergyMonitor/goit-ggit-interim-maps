// The map's data: facetful tables `core` (draw/filter/count) and `detail` (everything else), plus the
// core columns copied out once into typed arrays for the GPU and picking.
//
// Facets are disjunctive: OR within a facet, AND between facets, and each facet's counts apply every
// filter except its own, so they show what ticking another value would add.
import { Facetful, type Result } from 'facetful';
import type { MapConfig, FacetConfig } from '../config.ts';
import { dataUrl, fetchData } from './source.ts';
import { fold } from './fold.ts';

export interface Filters {
  /** facet key -> ticked values; empty or missing = no filter */
  facets: Record<string, string[]>;
  /** the text being typed; counts once it has 3 characters */
  search: string;
  /** committed search terms (chips). A unit matches when ANY term, or the typed text, matches. */
  terms: string[];
  /** search columns to look in (config.searchIn); null = all of them */
  searchIn: string[] | null;
  /** start years [from, to], inclusive; null = no filter */
  years: [number, number] | null;
  /** keys of section facets (FacetConfig.scope) switched off: their units are hidden */
  off: string[];
}

export interface Count { units: number; mw: number }
export interface Totals { units: number; plants: number; mw: number; min: number | null; max: number | null }
/** units (and capacity) per start year and colour value (color.field), with every filter but the year range;
 *  year null = no start year */
export interface YearCount { year: number | null; value: string; units: number; mw: number }
export interface Counts {
  facets: Record<string, Map<string, Count>>;
  totals: Totals;
  /** with a start-year chart */
  years: YearCount[] | null;
}

export type Row = Record<string, string | number | boolean | null>;

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const lit = (v: string) => `'${v.replaceAll("'", "''")}'`;

export class TrackerData {
  readonly n: number;
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  readonly capacity: Float64Array;
  readonly pid: Int32Array;
  /** index into config.color.values order (last = other) */
  readonly colorIdx: Uint8Array;
  /** with data.lines or data.areas: 1 for units drawn as lines, 2 for areas, 0 for points; and every
   *  unit's bbox (a point's is its lon/lat) */
  readonly line: Uint8Array | null;
  /** with config.shapes: 1 + the index of the shape a unit is drawn with, 0 for none */
  readonly shape: Uint8Array | null;
  readonly bbox: { x0: Float64Array; y0: Float64Array; x1: Float64Array; y1: Float64Array } | null;
  /** values per facet, in display order */
  readonly facetValues: Record<string, string[]>;
  /** first and last start year in the data, when the core file has them (config.startYear) */
  readonly yearSpan: [number, number] | null;
  /** each unit's position in the kept source file (prep.keepSource), for downloads */
  readonly src: Int32Array | null;
  /** row names once the detail file is in */
  names: string[] | null = null;
  /** per-unit detail columns the hover popup and the red flag read, once the detail file is in */
  hover: Record<string, string[]> | null = null;
  /** settles when the detail file is loaded (see loadDetail) */
  readonly detailReady: Promise<void>;
  private detailDone!: (err?: unknown) => void;
  private detailCols: string[] = [];

  private constructor(private db: Facetful, readonly config: MapConfig, cols: {
    lon: Float64Array; lat: Float64Array; capacity: Float64Array; pid: Int32Array; colorIdx: Uint8Array;
    line: Uint8Array | null; bbox: TrackerData['bbox']; src: Int32Array | null; shape: Uint8Array | null;
  }, facetValues: Record<string, string[]>, yearSpan: [number, number] | null) {
    this.n = cols.lon.length;
    this.lon = cols.lon; this.lat = cols.lat; this.capacity = cols.capacity; this.pid = cols.pid; this.colorIdx = cols.colorIdx;
    this.line = cols.line; this.bbox = cols.bbox; this.src = cols.src; this.shape = cols.shape;
    this.facetValues = facetValues;
    this.yearSpan = yearSpan;
    this.detailReady = new Promise((ok, fail) => { this.detailDone = err => (err ? fail(err) : ok()); });
    this.detailReady.catch(() => {});
  }

  /** load the core file; the detail file starts loading once `loadDetail()` is called */
  static async open(config: MapConfig): Promise<TrackerData> {
    const sides = (['countries', 'regions'] as const).filter(t => config.data[t]).map(t => [t, fetchData(dataUrl(config, t))] as const);
    const [db, buf] = await Promise.all([Facetful.open(), fetchData(dataUrl(config, 'core'))]);
    await db.load('core', buf);
    for (const [t, p] of sides) await db.load(t, await p);
    const C = { table: 'core' };

    const cf = config.color.field;
    const lines = !!(config.data.lines || config.data.areas);
    const shapeFields = [...new Set((config.shapes ?? []).map(x => x.field))];
    const kept = !!config.data.kept;
    const r = await db.query(`select idx, lon, lat, capacity, pid, ${q(cf)} as color${lines ? ', line, x0, y0, x1, y1' : ''}${kept ? ', src' : ''}${shapeFields.map((f, k) => `, ${q(f)} as shape${k}`).join('')} from t`, { ...C, dictText: true });
    const idx = r.columnRaw('idx').values!;
    const n = idx.length;
    const scatterF = (name: string) => {
      const v = r.columnRaw(name).values!, out = new Float64Array(n);
      for (let k = 0; k < n; k++) out[idx[k]] = v[k];
      return out;
    };
    const pidV = r.columnRaw('pid').values!, pid = new Int32Array(n);
    for (let k = 0; k < n; k++) pid[idx[k]] = pidV[k];
    const colors = Object.keys(config.color.values);
    const colorOf = new Map(colors.map((c, i) => [c, i]));
    const colorIdx = new Uint8Array(n);
    const col = r.columnRaw('color');
    if (col.codes) {
      const dict = r.dictionary('color')!;
      const map = dict.map(v => colorOf.get(v) ?? colors.length);
      for (let k = 0; k < n; k++) colorIdx[idx[k]] = map[col.codes[k]];
    } else {
      const vals = r.column('color');
      for (let k = 0; k < n; k++) colorIdx[idx[k]] = colorOf.get(String(vals[k])) ?? colors.length;
    }

    // facet value lists: configured order first, then anything else present, alphabetically
    const lists = await Promise.all(config.facets.map(f =>
      db.query(`select ${q(f.field)} as v from t ${f.scope ? `where ${q(f.scope.field)} = ${lit(f.scope.value)}` : ''} group by 1`, { table: sideTable(config, f) ?? 'core' })));
    const facetValues: Record<string, string[]> = {};
    config.facets.forEach((f, i) => {
      const present = lists[i].column('v').filter((v): v is string => typeof v === 'string' && v !== '');
      const order = f.values ?? [];
      facetValues[f.key] = [...order.filter(v => present.includes(v)),
        ...present.filter(v => !order.includes(v)).sort((a, b) => a.localeCompare(b))];
    });

    let line: Uint8Array | null = null, bbox: TrackerData['bbox'] = null;
    if (lines) {
      const v = r.columnRaw('line').values!;
      line = new Uint8Array(n);
      for (let k = 0; k < n; k++) line[idx[k]] = v[k];
      bbox = { x0: scatterF('x0'), y0: scatterF('y0'), x1: scatterF('x1'), y1: scatterF('y1') };
    }
    // prep leaves the start column out when too few built units have a start year: no chart then
    let yearSpan: [number, number] | null = null;
    if (config.startYear && (await db.describe(C)).columns.some(c => c.name === 'start')) {
      const y = [...(await db.query('select min(start) as lo, max(start) as hi from t', C)).rows()][0];
      if (y?.lo != null) yearSpan = [Number(y.lo), Number(y.hi)];
    }
    let src: Int32Array | null = null;
    if (kept) {
      const v = r.columnRaw('src').values!;
      src = new Int32Array(n);
      for (let k = 0; k < n; k++) src[idx[k]] = v[k];
    }
    let shape: Uint8Array | null = null;
    if (config.shapes?.length) {
      shape = new Uint8Array(n);
      shapeFields.forEach((f, k) => {
        const vals = r.column(`shape${k}`);
        const rules = config.shapes!.map((x, at) => [x, at] as const).filter(([x]) => x.field === f);
        for (let j = 0; j < n; j++) {
          const hit = rules.find(([x]) => x.value === String(vals[j] ?? ''));
          if (hit) shape![idx[j]] = hit[1] + 1;
        }
      });
    }
    return new TrackerData(db, config, { lon: scatterF('lon'), lat: scatterF('lat'), capacity: scatterF('capacity'), pid, colorIdx, line, bbox, src, shape }, facetValues, yearSpan);
  }

  /** start loading the detail file (table, popups, names); resolves when ready */
  loadDetail(): Promise<void> {
    (async () => {
      const buf = await fetchData(dataUrl(this.config, 'detail'));
      await this.db.load('detail', buf);
      const info = await this.db.describe({ table: 'detail' });
      this.detailCols = info.columns.map(c => c.name);
      const r = await this.db.query(`select idx, ${q(this.config.fields.name)} as name from t`, { table: 'detail' });
      const idx = r.columnRaw('idx').values!, names = r.column('name');
      const out = new Array<string>(this.n);
      for (let k = 0; k < idx.length; k++) out[idx[k]] = (names[k] as string) ?? '';
      this.names = out;
      // what the hover popup shows per unit; a column the data doesn't have yet is simply left out
      const h = this.config.hover, want = [...new Set([h?.segment, h?.id, ...(h?.fields ?? []).map(x => x.field), this.config.flag?.field]
        .filter((c): c is string => !!c && this.detailCols.includes(c)))];
      if (want.length) {
        const hr = await this.db.query(`select idx, ${want.map(q).join(', ')} from t`, { table: 'detail' });
        const hi = hr.columnRaw('idx').values!;
        const cols: Record<string, string[]> = {};
        for (const c of want) {
          const vals = hr.column(c), col = new Array<string>(this.n).fill('');
          for (let k = 0; k < hi.length; k++) col[hi[k]] = vals[k] == null ? '' : String(vals[k]);
          cols[c] = col;
        }
        this.hover = cols;
      }
    })().then(() => this.detailDone(), err => this.detailDone(err ?? new Error('detail load failed')));
    return this.detailReady;
  }

  // ---- filters ----

  private side(facet: FacetConfig) { return sideTable(this.config, facet); }

  private where(f: Filters, skip: string | null, alias = ''): string {
    const c: string[] = [];
    for (const facet of this.config.facets) {
      const vs = f.facets[facet.key];
      // a section's own units, in SQL: everything else is none of its business
      const others = facet.scope ? `${alias}${q(facet.scope.field)} <> ${lit(facet.scope.value)}` : '';
      if (facet.key !== skip && facet.scope && f.off?.includes(facet.key)) { c.push(others); continue; }
      if (facet.key === skip || !vs?.length) continue;
      const list = vs.map(lit).join(', ');
      const side = this.side(facet);
      const cond = side
        ? `${alias}idx in (select idx from ${side} where ${q(facet.field)} in (${list}))`
        : `${alias}${q(facet.field)} in (${list})`;
      c.push(others ? `(${others} or ${cond})` : cond);
    }
    if (f.years && skip !== YEARS && this.yearSpan) c.push(`${alias}start between ${f.years[0] | 0} and ${f.years[1] | 0}`);
    const terms = searchTerms(f);
    if (terms.length) {
      const all = Object.keys(this.config.prep.search);
      const cols = f.searchIn?.length ? all.filter(col => f.searchIn!.includes(col)) : all;
      // cast: a search column that is all numbers (start years) is stored as one, and LIKE needs text
      c.push(`(${terms.flatMap(s => cols.map(col => `cast(${alias}${q(col)} as text) like ${lit(`%${s}%`)}`)).join(' or ')})`);
    }
    return c.length ? `where ${c.join(' and ')}` : '';
  }

  /** which rows pass every filter: 1 byte per idx */
  async mask(f: Filters): Promise<{ mask: Uint8Array | null; matched: number }> {
    const w = this.where(f, null);
    if (!w) return { mask: null, matched: this.n };
    const r = await this.db.query(`select idx from t ${w}`, { table: 'core' });
    const idx = r.columnRaw('idx').values!;
    const mask = new Uint8Array(this.n);
    for (let k = 0; k < idx.length; k++) mask[idx[k]] = 1;
    return { mask, matched: idx.length };
  }

  /** all facet counts plus totals, in one fused batch */
  async counts(f: Filters): Promise<Counts> {
    const agg = `count(*) as n, sum(capacity) as mw`;
    const plain = this.config.facets.filter(x => !this.side(x));
    // a section counts only its own units
    const scoped = (facet: FacetConfig, w: string, alias = '') => {
      if (!facet.scope) return w;
      const own = `${alias}${q(facet.scope.field)} = ${lit(facet.scope.value)}`;
      return w ? `${w} and ${own}` : `where ${own}`;
    };
    const qs = plain.map((facet: FacetConfig) =>
      `select ${q(facet.field)} as v, ${agg} from t ${scoped(facet, this.where(f, facet.key))} group by 1`);
    qs.push(`select ${agg}, count(distinct pid) as plants, min(capacity) as mn, max(capacity) as mx from t ${this.where(f, null)}`);
    // started first so it runs alongside the facet queries
    const years = this.yearSpan
      ? this.db.query(`select start as y, ${q(this.config.color.field)} as s, count(*) as n, sum(capacity) as mw from t ${this.where(f, YEARS)} group by 1, 2`, { table: 'core' })
      : null;
    // facets on a side table (a unit under each of its countries/regions), joined to the unit (core idx is unique)
    const sided = this.config.facets.filter(x => this.side(x));
    const [rsCore, ...rsSide] = await Promise.all([
      this.db.query(qs, { table: 'core' }),
      ...sided.map(facet => this.db.query(
        `select t.${q(facet.field)} as v, count(*) as n, sum(k.capacity) as mw from t join core k on t.idx = k.idx ${this.where(f, facet.key, 'k.')} group by 1`,
        { table: this.side(facet)! })),
    ]);
    const byKey = new Map<string, Result>();
    plain.forEach((x, i) => byKey.set(x.key, rsCore[i]));
    sided.forEach((x, i) => byKey.set(x.key, rsSide[i]));
    const rs = [...this.config.facets.map(x => byKey.get(x.key)!), rsCore[rsCore.length - 1]];
    const facets: Record<string, Map<string, Count>> = {};
    this.config.facets.forEach((facet, i) => {
      const m = new Map<string, Count>();
      for (const row of rs[i].rows()) if (row.v != null) m.set(String(row.v), { units: Number(row.n), mw: Number(row.mw ?? 0) });
      facets[facet.key] = m;
    });
    const t = [...rs[rs.length - 1].rows()][0] ?? {};
    const yr = years && [...(await years).rows()].map(r => ({
      year: r.y == null ? null : Number(r.y), value: String(r.s ?? ''), units: Number(r.n), mw: Number(r.mw ?? 0) }));
    return {
      facets, years: yr,
      totals: { units: Number(t.n ?? 0), plants: Number(t.plants ?? 0), mw: Number(t.mw ?? 0),
        min: t.mn == null ? null : Number(t.mn), max: t.mx == null ? null : Number(t.mx) },
    };
  }

  // ---- detail ----

  /** units of a plant (by pid), core and detail columns together */
  async project(pid: number): Promise<Row[]> {
    await this.detailReady;
    const cols = this.detailCols.filter(c => c !== 'idx').map(c => `d.${q(c)}`);
    const core = [...new Set([this.config.color.field, this.config.fields.status, ...this.config.prep.core,
      ...(this.line ? ['line', 'x0', 'y0', 'x1', 'y1'] : [])])].map(c => `t.${q(c)}`);
    const r = await this.db.query(
      `select t.idx, t.lon, t.lat, t.capacity, ${core.join(', ')}, ${cols.join(', ')}
       from t join detail d on t.idx = d.idx where t.pid = ${pid | 0} order by t.capacity desc`, { table: 'core' });
    return [...r.rows()] as Row[];
  }

  /** every table row that passes the filters, in table order, as one result: the table reads cells
   *  straight from its columns (text columns as dictionary codes where the image has them) */
  async tableResult(f: Filters, sort: { field: string; desc: boolean } | null): Promise<Result> {
    await this.detailReady;
    const core = new Set(['idx', 'lon', 'lat', 'capacity', 'pid', this.config.color.field, ...this.config.facets.map(x => x.field), ...this.config.prep.core]);
    const ref = (c: string) => (core.has(c) ? `t.${q(c)}` : `d.${q(c)}`);
    const fields = new Set([...this.config.table.map(c => c.field), ...this.config.table.flatMap(c => (c.linkField ? [c.linkField] : []))]);
    const sel = [...fields].map(c => `${ref(c)} as ${q(c)}`);
    const order = sort ? `order by ${ref(sort.field)} ${sort.desc ? 'desc' : 'asc'}, t.idx` : 'order by t.idx';
    return this.db.query(
      `select ${sel.join(', ')} from t join detail d on t.idx = d.idx ${this.where(f, null, 't.')} ${order}`,
      { table: 'core', dictText: true });
  }

  /** the detail file has this column (a map-only column may not be in the data yet) */
  hasDetail(col: string) { return this.detailCols.includes(col); }

  /** every idx of a plant */
  unitsOf(pid: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) if (this.pid[i] === pid) out.push(i);
    return out;
  }
}

/** the search terms in force, folded for matching: every chip, plus the typed text from 3 characters */
export function searchTerms(f: Filters): string[] {
  const typed = f.search.trim();
  return [...(f.terms ?? []), ...(typed.length >= 3 ? [typed] : [])]
    .map(t => fold(t.trim()).replace(/[%_]/g, '')).filter(Boolean);
}

/** `where` skip key for the start-year range (not a facet key: facet keys are config words) */
const YEARS = '\0years';

/** the side table a facet reads, when its units can have several values (cross-border units) */
function sideTable(config: MapConfig, facet: FacetConfig): 'countries' | 'regions' | null {
  if (facet.field === 'country' && config.data.countries) return 'countries';
  if (facet.field === 'region' && config.data.regions) return 'regions';
  return null;
}
