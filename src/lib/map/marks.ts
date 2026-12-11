// What the map draws: one mark per plant location. Units with the same plant id at the same
// coordinates share a circle sized by their combined capacity; when they differ in colour the
// circle is a pie with capacity-proportional slices (like interim-maps' linkAssets). Both follow
// the filters: only visible units count.
//
// Slices are kept as cumulative fractions per colour slot (0..255 per slot, slot order), which the
// shader reads directly: the slice under an angle is the first slot whose end is past it.

/** colour slots a pie can hold (3 x vec4 in the shader) */
export const MAX_SLOTS = 12;

export interface UnitColumns {
  n: number;
  lon: Float64Array;
  lat: Float64Array;
  capacity: Float64Array;
  pid: Int32Array;
  /** colour slot per unit, < MAX_SLOTS */
  slot: Uint8Array;
  /** units drawn as circles (1 byte per unit; e.g. not pipeline segments); all when omitted */
  include?: Uint8Array | null;
}

/** markOf for units that are not drawn as circles */
export const NO_MARK = 0xffffffff;

export class Marks {
  readonly n: number;
  readonly lon: Float64Array;
  readonly lat: Float64Array;
  /** plant id per mark */
  readonly pid: Int32Array;
  /** a representative unit per mark (the largest), e.g. for its name */
  readonly first: Uint32Array;
  /** mark per unit */
  readonly markOf: Uint32Array;
  /** combined capacity of all of a mark's units, unfiltered (fixes the size scale) */
  readonly fullCapacity: Float64Array;
  /** slots present in the mark's units, as bits */
  readonly slotBits: Uint16Array;

  // current state (after `update`)
  /** combined capacity of the visible units */
  readonly capacity: Float64Array;
  /** 1 when any unit is visible */
  readonly visible: Uint8Array;
  /** MAX_SLOTS cumulative slice ends per mark, 0..255 */
  readonly slices: Uint8Array;
  private weight: Float64Array;

  constructor(private units: UnitColumns) {
    const { n, lon, lat, pid, capacity, slot, include } = units;
    for (let i = 0; i < n; i++) if (slot[i] >= MAX_SLOTS) throw new Error(`colour slot ${slot[i]} >= ${MAX_SLOTS}`);
    // group by (pid, lon, lat): sort, then walk runs
    const ord = Uint32Array.from({ length: n }, (_, i) => i).filter(i => !include || include[i] === 1)
      .sort((a, b) => pid[a] - pid[b] || lon[a] - lon[b] || lat[a] - lat[b] || capacity[b] - capacity[a]);
    this.markOf = new Uint32Array(n).fill(NO_MARK);
    const starts: number[] = [];
    for (let k = 0; k < ord.length; k++) {
      const i = ord[k], j = k > 0 ? ord[k - 1] : -1;
      if (j < 0 || pid[i] !== pid[j] || lon[i] !== lon[j] || lat[i] !== lat[j]) starts.push(k);
      this.markOf[i] = starts.length - 1;
    }
    const m = (this.n = starts.length);
    this.lon = new Float64Array(m); this.lat = new Float64Array(m); this.pid = new Int32Array(m);
    this.first = new Uint32Array(m); this.fullCapacity = new Float64Array(m); this.slotBits = new Uint16Array(m);
    for (let k = 0; k < m; k++) {
      const i = ord[starts[k]];
      this.lon[k] = lon[i]; this.lat[k] = lat[i]; this.pid[k] = pid[i]; this.first[k] = i;
    }
    for (let i = 0; i < n; i++) {
      const k = this.markOf[i];
      if (k === NO_MARK) continue;
      this.fullCapacity[k] += capacity[i] > 0 ? capacity[i] : 0; // also skips NaN (no capacity)
      this.slotBits[k] |= 1 << slot[i];
    }
    this.capacity = new Float64Array(m);
    this.visible = new Uint8Array(m);
    this.slices = new Uint8Array(m * MAX_SLOTS);
    this.weight = new Float64Array(m * MAX_SLOTS);
    this.update(null);
  }

  /** recompute sizes and pies from the visible units (mask: 1 byte per unit, null = all) */
  update(mask: Uint8Array | null) {
    const { n, capacity, slot } = this.units;
    const S = MAX_SLOTS, w = this.weight, cap = this.capacity, vis = this.visible, out = this.slices;
    w.fill(0); cap.fill(0); vis.fill(0);
    for (let i = 0; i < n; i++) {
      if (mask && !mask[i]) continue;
      const k = this.markOf[i];
      if (k === NO_MARK) continue;
      const c = capacity[i] > 0 ? capacity[i] : 0;
      cap[k] += c;
      // zero-capacity units still colour a mark that has nothing else
      w[k * S + slot[i]] += c > 0 ? c : 1e-9;
      vis[k] = 1;
    }
    for (let k = 0; k < this.n; k++) {
      const o = k * S;
      let total = 0;
      for (let s = 0; s < S; s++) total += w[o + s];
      if (!total) { out.fill(255, o, o + S); continue; }
      let run = 0, last = 0;
      for (let s = 0; s < S; s++) if (w[o + s] > 0) last = s;
      for (let s = 0; s < S; s++) {
        run += w[o + s];
        out[o + s] = s >= last ? 255 : Math.round((run / total) * 255);
      }
    }
  }

  /** marks of these units, without repeats */
  marksOf(units: Iterable<number>): number[] {
    const seen = new Set<number>();
    for (const i of units) if (this.markOf[i] !== NO_MARK) seen.add(this.markOf[i]);
    return [...seen];
  }
}
