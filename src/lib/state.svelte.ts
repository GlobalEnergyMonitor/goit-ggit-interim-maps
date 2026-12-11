// Reactive state for one tracker page: filters -> (mask to the map, then counts to the panel).
import type { MapConfig } from './config.ts';
import { TrackerData, type Filters, type Counts } from './data/engine.ts';
import { fetchData, siblingUrl } from './data/source.ts';

export interface MapHooks {
  /** show only these rows (null = all) */
  setMask(mask: Uint8Array | null): void;
  /** fly to fit these rows */
  fit(idxs: ArrayLike<number>): void;
  /** ring these rows */
  highlight(idxs: number[]): void;
  /** the map has drawn the data (spinner can go) */
  ready: Promise<void>;
}

export interface Selection {
  /** plants under the click, topmost first */
  pids: number[];
  /** the plant shown in the detail panel; null = choose from `pids` */
  pid: number | null;
  /** the units under the click. The card describes only these (of the chosen plant) until "show all". */
  hits: number[];
  /** the card shows every unit of the plant, not just the clicked ones */
  showAll: boolean;
}

export interface Manifest {
  built?: string;
  /** when the source file last changed (ISO), if prep could find out */
  sourceUpdated?: string | null;
  sourceName?: string;
}

export class TrackerState {
  data: TrackerData | null = $state.raw(null);
  filters: Filters = $state({ facets: {}, search: '', terms: [], searchIn: null, years: null, off: [] });
  /** the build's manifest: the banner's last-updated time and the download's file name */
  manifest: Manifest | null = $state.raw(null);
  /** which rows pass the filters (null = all): the filtered download reads it */
  mask: Uint8Array | null = $state.raw(null);
  /** plants in the selection: the clicked ones, or those gathered with shift/ctrl/cmd-click. The
   *  "download selected" button offers their units. */
  picked: ReadonlySet<number> = $state.raw(new Set<number>());
  counts: Counts | null = $state.raw(null);
  /** units that pass the filters (known before the counts arrive) */
  matched = $state(0);
  loading = $state(true);
  error = $state('');
  detailLoaded = $state(false);
  view: 'map' | 'table' = $state('map');
  /** the filter panel is hidden (wide screens) */
  panelHidden = $state(false);
  /** a phone: the map key is open */
  keyOpen = $state(false);
  selection: Selection | null = $state.raw(null);
  /** bumps on every filter change (table caches key on it) */
  generation = $state(0);
  /** bumps on "reset all" (inputs holding their own text clear themselves) */
  resets = $state(0);

  map: MapHooks | null = null;
  private seq = 0;

  /** the sections that start switched off (FacetConfig.startOff) */
  private readonly defaultOff: string[];

  constructor(readonly config: MapConfig) {
    this.defaultOff = config.facets.filter(f => f.scope && f.startOff).map(f => f.key);
    this.filters.off = [...this.defaultOff];
  }

  isOff(key: string) { return this.filters.off.includes(key); }
  /** a section's switch: show or hide all of its units */
  setOff(key: string, off: boolean) {
    if (off === this.isOff(key)) return;
    this.filters.off = off ? [...this.filters.off, key] : this.filters.off.filter(k => k !== key);
    this.changed(null);
  }

  /** load the core file, wait for the map to draw it, then counts and the detail file */
  async start(attachMap: (data: TrackerData) => MapHooks) {
    try {
      const data = await TrackerData.open(this.config);
      this.data = data;
      this.matched = data.n;
      this.map = attachMap(data);
      // sections that start off: have the mask ready before the map first draws (MapView applies it)
      if (this.filters.off.length) {
        const first = await data.mask($state.snapshot(this.filters) as Filters);
        this.mask = first.mask; this.matched = first.matched;
      }
      await this.map.ready;
      this.loading = false;
      this.refreshCounts(++this.seq);
      fetchData(siblingUrl(this.config, 'manifest.json'))
        .then(buf => { this.manifest = JSON.parse(new TextDecoder().decode(buf)); })
        .catch(e => console.warn('manifest not loaded:', e));
      data.loadDetail().then(() => { this.detailLoaded = true; }, e => { this.error = `Could not load details: ${e?.message ?? e}`; });
    } catch (e: any) {
      this.error = `Could not load the map data: ${e?.message ?? e}`;
      this.loading = false;
    }
  }

  isOn(key: string, value: string) { return this.filters.facets[key]?.includes(value) ?? false; }

  toggle(key: string, value: string) {
    const cur = this.filters.facets[key] ?? [];
    const on = !cur.includes(value);
    this.filters.facets[key] = on ? [...cur, value] : cur.filter(v => v !== value);
    this.changed(on && this.config.facets.find(f => f.key === key)?.fitOnSelect ? key : null);
  }

  clearFacet(key: string) {
    this.filters.facets[key] = [];
    this.changed(null);
  }

  clearAll() {
    this.filters.facets = {};
    this.filters.search = '';
    this.filters.terms = [];
    this.filters.off = [...this.defaultOff];
    this.filters.years = null;
    this.resets++;
    this.changed(null);
  }

  setSearch(s: string) {
    if (s === this.filters.search) return;
    this.filters.search = s;
    this.changed(null);
  }

  /** commit text as search terms (chips): a pasted list splits on commas, semicolons and new lines */
  addTerms(text: string) {
    const add = text.split(/[,;\n]+/).map(t => t.trim().toLowerCase()).filter(t => t && !this.filters.terms.includes(t));
    this.filters.search = '';
    if (!add.length) return;
    this.filters.terms = [...this.filters.terms, ...new Set(add)];
    this.changed(null);
  }
  removeTerm(i: number) {
    this.filters.terms = this.filters.terms.filter((_, k) => k !== i);
    this.changed(null);
  }
  /** search columns to look in; null = all */
  setSearchIn(cols: string[] | null) {
    this.filters.searchIn = cols;
    if (this.filters.terms.length || this.filters.search.trim().length >= 3) this.changed(null);
  }

  /** start years [from, to] inclusive, or null for all */
  setYears(r: [number, number] | null) {
    const cur = this.filters.years;
    if (r === cur || (r && cur && r[0] === cur[0] && r[1] === cur[1])) return;
    this.filters.years = r;
    this.changed(null);
  }

  get anyFilter() {
    const off = this.filters.off;
    if (off.length !== this.defaultOff.length || off.some(k => !this.defaultOff.includes(k))) return true;
    return this.filters.search.trim().length >= 3 || this.filters.terms.length > 0 || this.filters.years !== null || Object.values(this.filters.facets).some(v => v.length > 0);
  }

  /** a plain click: the plants under it become the selection, and the card opens on the units under it
   *  (`hits`; without them the card shows whole plants). An empty click clears both. */
  select(pids: number[], hits: number[] = []) {
    this.selection = pids.length ? { pids, pid: pids.length === 1 ? pids[0] : null, hits, showAll: false } : null;
    this.picked = new Set(pids);
    this.updateHighlight();
  }
  choose(pid: number) {
    if (!this.selection) return;
    this.selection = { ...this.selection, pid, showAll: false };
    this.picked = new Set([pid]);
    this.updateHighlight();
  }
  backToList() {
    if (this.selection && this.selection.pids.length > 1) {
      this.selection = { ...this.selection, pid: null, showAll: false };
      this.picked = new Set(this.selection.pids);
    }
    this.updateHighlight();
  }
  /** the card: every unit of the plant, or only the clicked ones */
  setShowAll(all: boolean) {
    if (!this.selection) return;
    this.selection = { ...this.selection, showAll: all };
    this.updateHighlight();
  }
  /** close the card; the selection (and its highlight) stays for the download button */
  closeDetail() { this.selection = null; }
  /** shift/ctrl/cmd-click: add these plants to the selection, or take them out; no card */
  togglePicked(pids: number[]) {
    if (!pids.length) return;
    const next = new Set(this.picked);
    for (const p of pids) if (next.has(p)) next.delete(p); else next.add(p);
    this.selection = null;
    this.picked = next;
    this.updateHighlight();
  }
  clearPicked() {
    this.selection = null;
    this.picked = new Set();
    this.updateHighlight();
  }

  /** the units the open card describes: the clicked units of its plant, or all of them */
  cardUnits(): number[] | null {
    const d = this.data, s = this.selection;
    if (!d || !s || s.pid == null) return null;
    const mine = s.hits.filter(i => d.pid[i] === s.pid);
    return s.showAll || !mine.length ? d.unitsOf(s.pid) : mine;
  }

  /** the highlight follows what is selected: the units a card describes, the clicked units while
   *  choosing among several plants, or every unit of the picked plants */
  private updateHighlight() {
    const d = this.data, s = this.selection;
    if (!d || !this.map) return;
    let idxs: number[] = [];
    const card = this.cardUnits();
    if (card) idxs = card;
    else if (s && s.hits.length) idxs = s.hits;
    else if (this.picked.size) for (let i = 0; i < d.n; i++) if (this.picked.has(d.pid[i])) idxs.push(i);
    this.map.highlight(idxs);
  }

  /** filters changed: the map first (mask), then counts; stale answers are dropped */
  private async changed(fitKey: string | null) {
    const d = this.data;
    if (!d || !this.map) return;
    const seq = ++this.seq;
    this.generation++;
    const f = $state.snapshot(this.filters) as Filters;
    try {
      const { mask, matched } = await d.mask(f);
      if (seq !== this.seq) return;
      this.map.setMask(mask);
      this.mask = mask;
      this.matched = matched;
      if (fitKey && mask && matched > 0) {
        const idxs: number[] = [];
        for (let i = 0; i < mask.length; i++) if (mask[i]) idxs.push(i);
        this.map.fit(idxs);
      }
      await this.refreshCounts(seq, f);
    } catch (e: any) {
      this.error = `Filter failed: ${e?.message ?? e}`;
    }
  }

  private async refreshCounts(seq: number, f: Filters = $state.snapshot(this.filters) as Filters) {
    const c = await this.data!.counts(f);
    if (seq === this.seq) this.counts = c;
  }
}
