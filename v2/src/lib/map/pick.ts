// Click/hover picking for the WebGL circles (by mark, see marks.ts): a 1-degree lon/lat grid narrows
// the candidates, then each is projected (works in every projection) and tested against its radius.
import type { Map as MapboxMap } from 'mapbox-gl';
import type { CirclesLayer } from './circles';

const W = 360, H = 180;

export class PickIndex {
  private start: Uint32Array;
  private items: Uint32Array;

  constructor(private lon: Float64Array, private lat: Float64Array) {
    const n = lon.length;
    const cell = new Uint32Array(n);
    const count = new Uint32Array(W * H + 1);
    for (let i = 0; i < n; i++) { cell[i] = this.cellOf(lon[i], lat[i]); count[cell[i] + 1]++; }
    for (let c = 0; c < W * H; c++) count[c + 1] += count[c];
    this.start = count.slice();
    this.items = new Uint32Array(n);
    const fill = count.slice(0, W * H);
    for (let i = 0; i < n; i++) this.items[fill[cell[i]]++] = i;
  }

  private cellOf(lon: number, lat: number) {
    const x = Math.min(W - 1, Math.max(0, Math.floor(lon + 180)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(lat + 90)));
    return y * W + x;
  }

  /** every point in a lon/lat box (lon may wrap past ±180) */
  *inBox(west: number, south: number, east: number, north: number): Generator<number> {
    if (east - west >= 360) { west = -180; east = 180; }
    const y0 = Math.max(0, Math.floor(south + 90)), y1 = Math.min(H - 1, Math.floor(north + 90));
    const xs: number[] = [];
    for (let x = Math.floor(west + 180); x <= Math.floor(east + 180); x++) {
      const xx = ((x % W) + W) % W;
      if (!xs.includes(xx)) xs.push(xx);
    }
    for (let y = y0; y <= y1; y++) for (const x of xs) {
      const c = y * W + x;
      for (let k = this.start[c]; k < this.start[c + 1]; k++) yield this.items[k];
    }
  }

  /** lon/lat box covering a screen rectangle, or null when part of it is off the globe */
  static screenBox(map: MapboxMap, x0: number, y0: number, x1: number, y1: number) {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]];
    let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
    const lons: number[] = [];
    for (const [x, y] of pts) {
      let ll;
      try { ll = map.unproject([x, y]); } catch { return null; }
      if (!ll || !Number.isFinite(ll.lng) || !Number.isFinite(ll.lat)) return null;
      lons.push(ll.lng); s = Math.min(s, ll.lat); n = Math.max(n, ll.lat);
    }
    // unwrap longitudes around the first one
    const l0 = lons[0];
    for (const l of lons) { const u = l0 + ((((l - l0) % 360) + 540) % 360) - 180; w = Math.min(w, u); e = Math.max(e, u); }
    return { west: w, south: s, east: e, north: n };
  }

  /**
   * Visible points whose circle (plus `slop` px) covers screen point (x, y), topmost first
   * (circles are drawn largest first, so the smaller one is on top).
   */
  pick(map: MapboxMap, layer: CirclesLayer, x: number, y: number, slop = 3): number[] {
    const zoom = map.getZoom();
    const reach = layer.maxRadiusAt(zoom) + slop;
    const box = PickIndex.screenBox(map, x - reach, y - reach, x + reach, y + reach);
    const isGlobe = (map as any).transform?.projection?.name === 'globe';
    const c = map.getCenter();
    // Within a few dozen px the projection is close to linear: screen ≈ p0 + J·(Δlon, Δlat).
    // That avoids a map.project per candidate (dense areas hold thousands of points per cell).
    let toScreen: (i: number) => { x: number; y: number };
    const ll0 = box ? map.unproject([x, y]) : null;
    if (box && ll0) {
      const dl = Math.max(1e-7, (box.east - box.west) / 8), dp = Math.max(1e-7, (box.north - box.south) / 8);
      const p0 = map.project(ll0), px = map.project([ll0.lng + dl, ll0.lat]), py = map.project([ll0.lng, ll0.lat + dp]);
      const a = (px.x - p0.x) / dl, b = (px.y - p0.y) / dl, cc = (py.x - p0.x) / dp, d = (py.y - p0.y) / dp;
      toScreen = i => {
        const dlon = ((((this.lon[i] - ll0.lng) % 360) + 540) % 360) - 180, dlat = this.lat[i] - ll0.lat;
        return { x: p0.x + a * dlon + cc * dlat, y: p0.y + b * dlon + d * dlat };
      };
    } else {
      toScreen = i => map.project([this.lon[i], this.lat[i]]);
    }
    const candidates = box ? this.inBox(box.west - 0.01, box.south - 0.01, box.east + 0.01, box.north + 0.01) : allIdx(this.lon.length);
    const hits: { i: number; pos: number }[] = [];
    for (const i of candidates) {
      if (!layer.isVisible(i)) continue;
      if (isGlobe && !frontSide(c.lng, c.lat, this.lon[i], this.lat[i])) continue;
      const p = toScreen(i);
      const r = layer.radiusAt(i, zoom) + slop;
      const dx = p.x - x, dy = p.y - y;
      if (dx * dx + dy * dy <= r * r) hits.push({ i, pos: layer.posOf[i] });
    }
    return hits.sort((a, b) => b.pos - a.pos).map(h => h.i);
  }

  /** visible points inside the current view, up to `limit`, smallest-on-top first */
  inView(map: MapboxMap, layer: CirclesLayer, limit: number): number[] {
    const b = map.getBounds();
    if (!b) return [];
    const out: number[] = [];
    for (const i of this.inBox(b.getWest(), b.getSouth(), b.getEast(), b.getNorth())) {
      if (layer.isVisible(i)) out.push(i);
    }
    // largest first: when capped, label the biggest plants
    out.sort((a, b) => layer.posOf[a] - layer.posOf[b]);
    return out.slice(0, limit);
  }
}

function* allIdx(n: number) { for (let i = 0; i < n; i++) yield i; }

/** on the camera's side of the globe (rough: within 90° of the centre) */
function frontSide(clon: number, clat: number, lon: number, lat: number) {
  const r = Math.PI / 180;
  return Math.sin(clat * r) * Math.sin(lat * r) + Math.cos(clat * r) * Math.cos(lat * r) * Math.cos((lon - clon) * r) > 0;
}
