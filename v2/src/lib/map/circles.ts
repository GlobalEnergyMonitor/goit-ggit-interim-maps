// Capacity-scaled circles drawn by our own WebGL in a Mapbox GL v3 custom layer (from spikes/render,
// where the sizing/fog reproduction was checked against Mapbox's native circles to <= 0.1 px).
//
// Projections:
//  - mercator: positions are MercatorCoordinate [0,1]; `matrix` maps them to clip. Drawn once per
//    visible world copy.
//  - globe: positions are Mapbox "globe world" (sphere R = 8192/2π); clip = projectionMatrix *
//    viewMatrix * p, blended into mercator by the transition factor like Mapbox's globe custom-layer
//    example. Back side culled by globeClippingPlane.
//  - naturalEarth: Mapbox refuses to call custom layers (projection.unsupportedLayers = ['custom']);
//    we lift that gate (private API) and feed coordinates from the same projection formula; `matrix`
//    (= transform.mercatorMatrix) already includes the projection's shear/scale adjustments.
//
// Precision: flat positions are float32 hi + lo pairs made relative to a per-frame reference point
// on the GPU; the reference translation is folded into the matrix in float64.
//
// Private Mapbox APIs used (pinned mapbox-gl 3.34.2; re-run spikes/render probe on upgrade):
//   transform.projection.{name,unsupportedLayers}, transform.coveringTiles, transform._fov,
//   painter._fogUniforms.
//
// One instance per mark (a plant location, see marks.ts): a circle, or a pie when its visible units
// differ in colour. Instances are drawn in `order` (largest first, so small circles sit on top and
// stay clickable); everything addressed from outside is by mark index.

import type { Map as MapboxMap, CustomLayerInterface } from 'mapbox-gl';
import { type Marks, MAX_SLOTS } from './marks';

export interface CircleStyle {
  palette: [number, number, number][]; // rgb 0..1 per colour slot (max MAX_SLOTS)
  highlight: [number, number, number];
  opacity: number;
  minRadius: number; maxRadius: number; // px at zoom <= 1
  highZoomMinRadius: number; highZoomMaxRadius: number; // px at zoom >= 10
  /** zoomed out, small units fade so the map shows where the capacity is rather than the unit count */
  lowZoomFade?: LowZoomFade;
  /** colour slots drawn above all others (marks holding any of them); within each group larger
   *  circles are drawn first */
  onTop?: number[];
}

export interface LowZoomFade {
  /** opacity multiplier for the smallest units */
  minOpacity: number;
  /** units of this capacity and above stay fully opaque */
  fullAt: number;
  /** the fade is full at or below `fromZoom` and gone by `toZoom` */
  fromZoom: number;
  toZoom: number;
}

const FLAG_VISIBLE = 1, FLAG_HIGHLIGHT = 2;

const VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_corner;
in vec2 a_flat_hi;
in vec2 a_flat_lo;
in vec3 a_globe;
in vec2 a_merc;       // mercator [0,1], for the tile-LOD lookup
in float a_size;      // 0..1 normalized sqrt(capacity)
in vec4 a_cum0;       // cumulative slice ends per colour slot (0..1), slots 0-3
in vec4 a_cum1;       // slots 4-7
in vec4 a_cum2;       // slots 8-11
in float a_flag;      // bit 0 visible, bit 1 highlighted

uniform mat4 u_flat_matrix;   // matrix * T(ref) [* S(ppm ratio) in globe]
uniform vec2 u_ref_hi;
uniform vec2 u_ref_lo;
uniform float u_world;        // mercator world-copy offset
uniform mat4 u_globe_matrix;  // projectionMatrix * viewMatrix (globe only)
uniform vec4 u_clip_plane;
uniform float u_mode;         // 0 flat, 1 globe
uniform float u_transition;   // globe -> mercator
uniform vec4 u_radius;        // (min, max) px at zoom 1, (min, max) px at zoom 10
uniform float u_zoom;
uniform sampler2D u_lod;      // tile zoom per mercator cell (R8); 255 = no tile
uniform vec2 u_w_center;      // clip w of the view centre: (globe, flat). Mapbox scales circles by w_centre / w
uniform vec2 u_viewport;      // device px
uniform float u_dpr;
uniform float u_pass;         // 0 all visible, 1 highlighted only (drawn on top)
uniform vec4 u_fade;          // (min opacity, size at full opacity, zoom fade full, zoom fade gone)

uniform vec4 u_fog_color;     // rgb + opacity (a = 0 disables), from Mapbox's own fog uniforms
uniform vec2 u_fog_range;
uniform vec3 u_cam_globe;     // camera position in globe world space
uniform float u_fog_shift;    // camera-to-centre distance in fog units: 0.5 / tan(fov / 2)

out vec2 v_corner;
out float v_radius;
out float v_fog;
out float v_alpha;
flat out vec4 v_cum0;
flat out vec4 v_cum1;
flat out vec4 v_cum2;

float fog_opacity(float t) {  // Mapbox's fog falloff (_prelude_fog)
  float falloff = 1.0 - min(1.0, exp(-6.0 * t));
  falloff *= falloff * falloff;
  return u_fog_color.a * min(1.0, 1.00747 * falloff);
}

void main() {
  int flag = int(a_flag + 0.5);
  bool hidden = (flag & 1) == 0 || (u_pass > 0.5 && (flag & 2) == 0);
  if (hidden) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 rel = (a_flat_hi - u_ref_hi) + (a_flat_lo - u_ref_lo) + vec2(u_world, 0.0);
  vec4 p = u_flat_matrix * vec4(rel, 0.0, 1.0);
  float persp = u_w_center.y / p.w;  // circle-pitch-scale 'map'
  v_fog = 0.0;
  if (u_mode > 0.5 && u_transition < 1.0) {
    if (u_transition < 0.5 && dot(u_clip_plane.xyz, a_globe) + u_clip_plane.w < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;
    }
    vec4 g = u_globe_matrix * vec4(a_globe, 1.0);
    if (u_fog_color.a > 0.0) {
      vec3 dir = normalize(a_globe - u_cam_globe);
      float glow = length(u_cam_globe - dot(u_cam_globe, dir) * dir) / ${(8192 / (2 * Math.PI)).toFixed(6)} + 1.5707963;
      float depth = u_fog_shift * g.w / u_w_center.x;
      v_fog = fog_opacity((mix(glow, depth, u_transition) - u_fog_range.x) / (u_fog_range.y - u_fog_range.x));
    }
    persp = mix(u_w_center.x / g.w, persp, u_transition);
    p = mix(g / g.w, p / p.w, u_transition);
  }
  // Mapbox evaluates zoom-and-data expressions at the drawing tile's zoom: clamp(zoom, tileZ, tileZ + 1)
  float z = u_zoom;
  float tz = texture(u_lod, a_merc).r * 255.0;
  if (tz < 254.5) z = clamp(z, tz, tz + 1.0);
  float t = clamp((z - 1.0) / 9.0, 0.0, 1.0);
  vec2 range = mix(u_radius.xy, u_radius.zw, t);
  float r = mix(range.x, range.y, a_size) * u_dpr * persp;
  if (u_pass > 0.5) r += 2.5 * u_dpr;  // highlight ring sits outside the circle
  v_radius = r;
  v_corner = a_corner * (r + 1.0);
  p /= p.w;
  p.xy += a_corner * (r + 1.0) * 2.0 / u_viewport;
  gl_Position = p;
  v_cum0 = a_cum0; v_cum1 = a_cum1; v_cum2 = a_cum2;
  // zoomed out: opacity grows with capacity (smoothstep on sqrt size), easing back to 1 as you zoom in
  float lowZoom = 1.0 - smoothstep(u_fade.z, u_fade.w, u_zoom);
  float bySize = mix(u_fade.x, 1.0, smoothstep(0.0, u_fade.y, a_size));
  v_alpha = u_pass > 0.5 ? 1.0 : mix(1.0, bySize, lowZoom);
}`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_corner;
in float v_radius;
flat in vec4 v_cum0;
flat in vec4 v_cum1;
flat in vec4 v_cum2;
uniform vec3 u_palette[${MAX_SLOTS}];
in float v_fog;
in float v_alpha;
uniform float u_opacity;
uniform vec3 u_fog_rgb;
uniform float u_dpr;
uniform float u_pass;
uniform vec3 u_highlight;
out vec4 frag;

// colour of the slice under this fragment: slices run clockwise from 12 o'clock in slot order
vec3 sliceColor() {
  float f = fract(atan(v_corner.x, v_corner.y) / 6.2831853);
  for (int k = 0; k < 4; k++) if (v_cum0[k] > f) return u_palette[k];
  for (int k = 0; k < 4; k++) if (v_cum1[k] > f) return u_palette[4 + k];
  for (int k = 0; k < 4; k++) if (v_cum2[k] > f) return u_palette[8 + k];
  return u_palette[${MAX_SLOTS - 1}];
}

void main() {
  float d = length(v_corner);
  float edge = v_radius - d;                 // px inside the edge
  float a = clamp(edge, 0.0, 1.0);           // edge fades r-1 -> r, like Mapbox circles
  if (a <= 0.0) discard;
  vec3 col;
  float alpha;
  if (u_pass > 0.5) {
    // highlight: an opaque ring 2 px wide just outside the circle
    float ring = 2.0 * u_dpr;
    a *= clamp(ring + 0.5 - edge, 0.0, 1.0);
    if (a <= 0.0) discard;
    col = u_highlight; alpha = a;
  } else {
    // thin darker outline so pale colours read on a light basemap and overlaps separate
    float w = 0.5 * u_dpr;
    float inner = clamp(edge - w, 0.0, 1.0);
    vec3 c = sliceColor();
    col = mix(c * 0.6, c, inner);
    alpha = a * u_opacity * v_alpha;
  }
  frag = vec4(mix(col, u_fog_rgb, v_fog) * alpha, alpha); // premultiplied
}`;

export const GLOBE_R = 8192 / (2 * Math.PI);
const LOD = 256; // tile-zoom lookup resolution over mercator space (z8 tiles = 1 texel)
const D2R = Math.PI / 180;

export function mercX(lon: number) { return (180 + lon) / 360; }
export function mercY(lat: number) {
  const s = Math.max(-85.051129, Math.min(85.051129, lat));
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (s * Math.PI) / 360))) / 360;
}
// identical to mapbox-gl NaturalEarth.project
function naturalEarth(lon: number, lat: number): [number, number] {
  const phi = lat * D2R, lam = lon * D2R;
  const phi2 = phi * phi, phi4 = phi2 * phi2;
  const x = lam * (0.8707 - 0.131979 * phi2 + phi4 * (-0.013791 + phi4 * (3971e-6 * phi2 - 1529e-6 * phi4)));
  const y = phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 5916e-6 * phi4)));
  return [(x / Math.PI + 0.5) * 0.5, 1 - (y / Math.PI + 1) * 0.5];
}

type FlatKind = 'mercator' | 'naturalEarth';

/** Mapbox only lets custom layers draw in mercator/globe; lift that gate for the current projection.
 *  Call after every setProjection. */
export function allowCustomLayers(map: MapboxMap) {
  const proj = (map as any).transform?.projection;
  if (proj?.unsupportedLayers?.includes('custom')) {
    proj.unsupportedLayers = proj.unsupportedLayers.filter((t: string) => t !== 'custom');
  }
}

function mat4Mul(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function translateScale(tx: number, ty: number, s: number): Float64Array {
  const m = new Float64Array(16);
  m[0] = s; m[5] = s; m[10] = 1; m[15] = 1; m[12] = tx; m[13] = ty;
  return m;
}
const split = (v: number) => { const hi = Math.fround(v); return [hi, Math.fround(v - hi)] as const; };

export class CirclesLayer implements CustomLayerInterface {
  id = 'gem-circles';
  type = 'custom' as const;
  renderingMode = '2d' as const;

  /** draw position -> mark, and mark -> draw position */
  readonly order: Uint32Array;
  readonly posOf: Uint32Array;
  /** normalized size 0..1 per mark (sqrt of visible capacity), shared with picking */
  readonly size: Float32Array;
  private sqrtMin = 0;
  private sqrtMax = 1;

  private map!: MapboxMap;
  private gl!: WebGL2RenderingContext;
  private prog!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private buf: Record<string, WebGLBuffer> = {};
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private flatKind: FlatKind | null = null;
  private flatHi = new Float32Array(0);
  private flatLo = new Float32Array(0);
  private flags: Uint8Array;           // by draw position
  private flagsDirty = false;
  private drawSize: Float32Array;      // by draw position
  private drawCum: Uint8Array;         // by draw position, MAX_SLOTS each
  private stateDirty = true;
  private anyHighlight = false;
  private lodTex!: WebGLTexture;
  private lodData = new Uint8Array(LOD * LOD);
  private lodKey = '';

  constructor(private pts: Marks, private style: CircleStyle) {
    const { n, fullCapacity } = pts;
    if (style.palette.length > MAX_SLOTS) throw new Error(`at most ${MAX_SLOTS} colours`);
    let topBits = 0;
    for (const s of style.onTop ?? []) topBits |= 1 << s;
    const group = (k: number) => (pts.slotBits[k] & topBits ? 1 : 0);
    this.order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => group(a) - group(b) || fullCapacity[b] - fullCapacity[a]);
    this.posOf = new Uint32Array(n);
    for (let p = 0; p < n; p++) this.posOf[this.order[p]] = p;
    // the size scale is fixed by the unfiltered capacities, so circles shrink as units are filtered out
    let smin = Infinity, smax = -Infinity;
    for (let k = 0; k < n; k++) { const s = Math.sqrt(fullCapacity[k]); if (s < smin) smin = s; if (s > smax) smax = s; }
    this.sqrtMin = smin; this.sqrtMax = smax;
    this.size = new Float32Array(n);
    this.flags = new Uint8Array(n);
    this.drawSize = new Float32Array(n);
    this.drawCum = new Uint8Array(n * MAX_SLOTS);
    this.refresh();
  }

  /** copy the marks' current sizes, pies and visibility into draw order */
  private refresh() {
    const m = this.pts, S = MAX_SLOTS, span = this.sqrtMax - this.sqrtMin;
    for (let k = 0; k < m.n; k++) {
      this.size[k] = span > 0 ? Math.min(1, Math.max(0, (Math.sqrt(m.capacity[k]) - this.sqrtMin) / span)) : 0;
    }
    for (let p = 0; p < m.n; p++) {
      const k = this.order[p];
      this.drawSize[p] = this.size[k];
      this.drawCum.set(m.slices.subarray(k * S, k * S + S), p * S);
      this.flags[p] = (this.flags[p] & ~FLAG_VISIBLE) | (m.visible[k] ? FLAG_VISIBLE : 0);
    }
    this.stateDirty = true;
    this.flagsDirty = true;
    this.map?.triggerRepaint();
  }

  /** radius in CSS px at a zoom, ignoring tile-LOD and perspective (for picking) */
  radiusAt(mark: number, zoom: number): number {
    const s = this.style, t = Math.min(1, Math.max(0, (zoom - 1) / 9));
    const lo = s.minRadius + (s.highZoomMinRadius - s.minRadius) * t;
    const hi = s.maxRadius + (s.highZoomMaxRadius - s.maxRadius) * t;
    return lo + (hi - lo) * this.size[mark];
  }

  maxRadiusAt(zoom: number): number {
    const s = this.style, t = Math.min(1, Math.max(0, (zoom - 1) / 9));
    return s.maxRadius + (s.highZoomMaxRadius - s.maxRadius) * t;
  }

  isVisible(mark: number) { return (this.flags[this.posOf[mark]] & FLAG_VISIBLE) !== 0; }

  /** visible units: 1 byte per unit (nonzero = shown), or null for all; marks resize and re-slice */
  setVisible(mask: Uint8Array | null) {
    this.pts.update(mask);
    this.refresh();
  }

  /** marks drawn with a highlight ring (e.g. the selected plant's) */
  setHighlight(marks: Iterable<number>) {
    const f = this.flags;
    for (let p = 0; p < f.length; p++) f[p] &= ~FLAG_HIGHLIGHT;
    this.anyHighlight = false;
    for (const k of marks) { f[this.posOf[k]] |= FLAG_HIGHLIGHT; this.anyHighlight = true; }
    this.flagsDirty = true;
    this.map?.triggerRepaint();
  }

  onAdd(map: MapboxMap, gl: WebGL2RenderingContext) {
    this.map = map; this.gl = gl;
    const sh = (t: number, s: string) => {
      const x = gl.createShader(t)!; gl.shaderSource(x, s); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x) ?? 'shader');
      return x;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    for (const u of ['u_flat_matrix', 'u_ref_hi', 'u_ref_lo', 'u_world', 'u_globe_matrix', 'u_clip_plane', 'u_mode',
      'u_transition', 'u_radius', 'u_zoom', 'u_lod', 'u_w_center', 'u_pass', 'u_highlight',
      'u_fog_color', 'u_fog_range', 'u_cam_globe', 'u_fog_shift', 'u_fog_rgb', 'u_viewport', 'u_dpr', 'u_palette', 'u_opacity', 'u_fade']) {
      this.loc[u] = gl.getUniformLocation(p, u);
    }

    // static per-instance attributes, in draw order
    const { n, lon, lat } = this.pts;
    const globe = new Float32Array(n * 3), merc = new Float32Array(n * 2);
    for (let q = 0; q < n; q++) {
      const i = this.order[q];
      const la = lat[i] * D2R, lo = lon[i] * D2R;
      globe[q * 3] = Math.cos(la) * Math.sin(lo) * GLOBE_R;
      globe[q * 3 + 1] = -Math.sin(la) * GLOBE_R;
      globe[q * 3 + 2] = Math.cos(la) * Math.cos(lo) * GLOBE_R;
      merc[q * 2] = mercX(lon[i]); merc[q * 2 + 1] = mercY(lat[i]);
    }

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const attr = (name: string, data: ArrayBufferView, comps: number, type: number, divisor: number, usage: number = gl.STATIC_DRAW,
      opts: { normalized?: boolean; stride?: number; offset?: number; buffer?: string } = {}) => {
      let b = opts.buffer ? this.buf[opts.buffer] : undefined;
      if (!b) {
        b = gl.createBuffer()!; this.buf[opts.buffer ?? name] = b;
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
      } else gl.bindBuffer(gl.ARRAY_BUFFER, b);
      const l = gl.getAttribLocation(p, name);
      if (l < 0) return;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, comps, type, opts.normalized ?? false, opts.stride ?? 0, opts.offset ?? 0);
      gl.vertexAttribDivisor(l, divisor);
    };
    attr('a_corner', new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2, gl.FLOAT, 0);
    attr('a_flat_hi', new Float32Array(n * 2), 2, gl.FLOAT, 1, gl.DYNAMIC_DRAW);
    attr('a_flat_lo', new Float32Array(n * 2), 2, gl.FLOAT, 1, gl.DYNAMIC_DRAW);
    attr('a_globe', globe, 3, gl.FLOAT, 1);
    attr('a_merc', merc, 2, gl.FLOAT, 1);
    attr('a_size', this.drawSize, 1, gl.FLOAT, 1, gl.DYNAMIC_DRAW);
    // the slice ends: MAX_SLOTS bytes per instance, read as three normalized vec4s
    for (let v = 0; v < 3; v++) {
      attr(`a_cum${v}`, this.drawCum, 4, gl.UNSIGNED_BYTE, 1, gl.DYNAMIC_DRAW,
        { normalized: true, stride: MAX_SLOTS, offset: v * 4, buffer: 'cum' });
    }
    attr('a_flag', this.flags, 1, gl.UNSIGNED_BYTE, 1, gl.DYNAMIC_DRAW);
    this.stateDirty = false;
    gl.bindVertexArray(null);

    this.lodTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.lodTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LOD, LOD, 0, gl.RED, gl.UNSIGNED_BYTE, this.lodData.fill(255));
    this.flatKind = null;
  }

  onRemove(_map: MapboxMap, gl: WebGL2RenderingContext) {
    gl.deleteProgram(this.prog);
    for (const b of Object.values(this.buf)) gl.deleteBuffer(b);
    gl.deleteVertexArray(this.vao);
    gl.deleteTexture(this.lodTex);
    this.buf = {};
  }

  // Which zoom Mapbox would draw each part of the world at: the covering tiles a GeoJSON source
  // (tileSize 512, maxzoom 18) gets for this camera. Private API (transform.coveringTiles).
  private updateLod() {
    const tr = (this.map as any).transform;
    const key = `${tr.projection.name}|${tr.zoom}|${tr.center.lng}|${tr.center.lat}|${tr.pitch}|${tr.bearing}|${tr.width}x${tr.height}`;
    if (key === this.lodKey) return;
    this.lodKey = key;
    let tiles: any[] = [];
    try {
      tiles = tr.coveringTiles({ tileSize: 512, minzoom: 0, maxzoom: 18, roundZoom: false })
        .map((t: any) => t.canonical).sort((a: any, b: any) => a.z - b.z);
    } catch { /* private API changed: fall back to the plain zoom */ }
    const d = this.lodData.fill(255);
    for (const { z, x, y } of tiles) {
      const span = LOD / (1 << z);
      const x0 = Math.floor(x * span), y0 = Math.floor(y * span);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * span)), y1 = Math.max(y0 + 1, Math.floor((y + 1) * span));
      for (let yy = y0; yy < y1; yy++) d.fill(z, yy * LOD + x0, yy * LOD + x1);
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.lodTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LOD, LOD, gl.RED, gl.UNSIGNED_BYTE, d);
  }

  private ensureFlat(kind: FlatKind) {
    if (this.flatKind === kind) return;
    const { n, lon, lat } = this.pts;
    if (this.flatHi.length !== n * 2) { this.flatHi = new Float32Array(n * 2); this.flatLo = new Float32Array(n * 2); }
    for (let q = 0; q < n; q++) {
      const i = this.order[q];
      const [x, y] = kind === 'mercator' ? [mercX(lon[i]), mercY(lat[i])] : naturalEarth(lon[i], lat[i]);
      const [xh, xl] = split(x), [yh, yl] = split(y);
      this.flatHi[q * 2] = xh; this.flatHi[q * 2 + 1] = yh;
      this.flatLo[q * 2] = xl; this.flatLo[q * 2 + 1] = yl;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.a_flat_hi); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.flatHi);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.a_flat_lo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.flatLo);
    this.flatKind = kind;
  }

  render(gl: WebGL2RenderingContext, matrix: number[], _projection?: any, _toMerc?: number[],
    transition?: number, centerInMerc?: number[], ppmRatio?: number, params?: any) {
    const projName: string = (this.map as any).transform.projection.name;
    if (projName !== 'globe' && projName !== 'mercator' && projName !== 'naturalEarth') return;
    const isGlobe = projName === 'globe';
    const flatKind: FlatKind = projName === 'naturalEarth' ? 'naturalEarth' : 'mercator';
    this.ensureFlat(flatKind);
    if (this.flagsDirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.a_flag);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.flags);
      this.flagsDirty = false;
    }
    if (this.stateDirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.a_size);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.drawSize);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.cum);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.drawCum);
      this.stateDirty = false;
    }

    // reference point near the view centre, in the flat coordinate system
    const c = this.map.getCenter();
    const [rx, ry] = flatKind === 'mercator' ? [mercX(c.lng), mercY(c.lat)] : naturalEarth(c.lng, c.lat);
    let flat: Float64Array;
    if (isGlobe && centerInMerc && ppmRatio !== undefined) {
      // merc' = (merc - centre) * ratio + centre  ==>  M * T(centre) * S(ratio) * T(ref - centre)
      const a = mat4Mul(matrix, translateScale(centerInMerc[0], centerInMerc[1], ppmRatio));
      flat = mat4Mul(a, translateScale(rx - centerInMerc[0], ry - centerInMerc[1], 1));
    } else {
      flat = mat4Mul(matrix, translateScale(rx, ry, 1));
    }
    this.updateLod();

    const s = this.style;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.loc.u_flat_matrix, false, new Float32Array(flat));
    const [rxh, rxl] = split(rx), [ryh, ryl] = split(ry);
    gl.uniform2f(this.loc.u_ref_hi, rxh, ryh);
    gl.uniform2f(this.loc.u_ref_lo, rxl, ryl);
    gl.uniform1f(this.loc.u_mode, isGlobe ? 1 : 0);
    gl.uniform1f(this.loc.u_transition, isGlobe ? (transition ?? 0) : 1);
    const wOf = (m: ArrayLike<number>, x: number, y: number, z: number) => m[3] * x + m[7] * y + m[11] * z + m[15];
    let wGlobe = 1;
    if (isGlobe && params) {
      const gm = mat4Mul(params.projectionMatrix, params.viewMatrix);
      gl.uniformMatrix4fv(this.loc.u_globe_matrix, false, new Float32Array(gm));
      gl.uniform4fv(this.loc.u_clip_plane, params.globeClippingPlane ?? [0, 0, 0, 1]);
      const la = c.lat * D2R, lo = c.lng * D2R;
      wGlobe = wOf(gm, Math.cos(la) * Math.sin(lo) * GLOBE_R, -Math.sin(la) * GLOBE_R, Math.cos(la) * Math.cos(lo) * GLOBE_R);
    }
    gl.uniform2f(this.loc.u_w_center, wGlobe, wOf(flat, 0, 0, 0));

    // fog: reuse the values Mapbox computed for its own layers this frame (private: painter._fogUniforms)
    const fogU = isGlobe ? (this.map as any).painter?._fogUniforms : null;
    const plane = params?.globeClippingPlane;
    if (fogU && plane && plane[3] < 0) {
      const camLen = (GLOBE_R * GLOBE_R) / -plane[3];
      const fc = fogU.u_fog_color, fr = fogU.u_fog_range;
      gl.uniform4f(this.loc.u_fog_color, fc[0], fc[1], fc[2], fc[3]);
      gl.uniform3f(this.loc.u_fog_rgb, fc[0], fc[1], fc[2]);
      gl.uniform2f(this.loc.u_fog_range, fr[0], fr[1]);
      gl.uniform3f(this.loc.u_cam_globe, plane[0] * camLen, plane[1] * camLen, plane[2] * camLen);
      gl.uniform1f(this.loc.u_fog_shift, 0.5 / Math.tan((this.map as any).transform._fov / 2));
    } else {
      gl.uniform4f(this.loc.u_fog_color, 0, 0, 0, 0);
      gl.uniform3f(this.loc.u_fog_rgb, 0, 0, 0);
    }
    gl.uniform4f(this.loc.u_radius, s.minRadius, s.maxRadius, s.highZoomMinRadius, s.highZoomMaxRadius);
    gl.uniform1f(this.loc.u_zoom, this.map.getZoom());
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lodTex);
    gl.uniform1i(this.loc.u_lod, 0);
    gl.uniform2f(this.loc.u_viewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1f(this.loc.u_dpr, window.devicePixelRatio || 1);
    gl.uniform3fv(this.loc.u_palette, new Float32Array(s.palette.flat()));
    gl.uniform3f(this.loc.u_highlight, ...s.highlight);
    gl.uniform1f(this.loc.u_opacity, s.opacity);
    const f = s.lowZoomFade;
    if (f) {
      const full = this.sqrtMax > this.sqrtMin ? (Math.sqrt(f.fullAt) - this.sqrtMin) / (this.sqrtMax - this.sqrtMin) : 0;
      gl.uniform4f(this.loc.u_fade, f.minOpacity, Math.max(1e-6, full), f.fromZoom, f.toZoom);
    } else {
      gl.uniform4f(this.loc.u_fade, 1, 1e-6, 0, 1); // no fade
    }

    // mercator repeats the world sideways: draw each copy in view
    const worlds = [0];
    if (projName === 'mercator') {
      const b = this.map.getBounds();
      if (b) {
        const w0 = Math.floor((b.getWest() + 180) / 360), w1 = Math.floor((b.getEast() + 180) / 360);
        worlds.length = 0;
        for (let w = Math.max(w0, -3); w <= Math.min(w1, 3); w++) worlds.push(w);
      }
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    for (const pass of this.anyHighlight ? [0, 1] : [0]) {
      gl.uniform1f(this.loc.u_pass, pass);
      for (const w of worlds) {
        gl.uniform1f(this.loc.u_world, w);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.pts.n);
      }
    }
    gl.bindVertexArray(null);
  }
}
