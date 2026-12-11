// Settings shared by every map.
export const MAPBOX_TOKEN = 'pk.eyJ1IjoiZ2VtdGVhbTEiLCJhIjoiY21la2l0bmQ0MDY1eDJqcHB0cGkyZHh6NyJ9.Mas7dPxjgHVMfdnMvYrJig';

/** The basemaps the map buttons switch between. Each one except satellite is a whole Mapbox style,
 *  loaded as a style import under our own layers, so switching swaps only the basemap. Satellite is
 *  a raster layer laid over the default basemap. "Default" is the 2026 brand basemap (gemteam1
 *  "[2026 update] GEM Tracker - Option D", the one the gem-viz chemicals map uses). */
export type BasemapName = 'default' | 'satellite' | 'light' | 'dark';
export const BASEMAPS: { name: BasemapName; label: string; style?: string }[] = [
  { name: 'default', label: 'Default', style: 'mapbox://styles/gemteam1/cmnzzk2nz006001sd24oc6ry1' },
  { name: 'satellite', label: 'Satellite' },
  { name: 'light', label: 'Light', style: 'mapbox://styles/mapbox/light-v11' },
  { name: 'dark', label: 'Dark', style: 'mapbox://styles/mapbox/dark-v11' },
];
export const DEFAULT_BASEMAP = BASEMAPS[0].style!;
/** the style the map is built on: no layers of its own, the basemap imported beneath ours */
export function mapboxStyle(basemap: BasemapName) {
  return {
    version: 8 as const,
    glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
    sources: {},
    layers: [],
    imports: [{ id: 'basemap', url: BASEMAPS.find(b => b.name === basemap)?.style ?? DEFAULT_BASEMAP }],
  };
}

/** The projection and basemap the reader last picked, kept in the browser's localStorage so a
 *  reload, or any other map on this site, opens the same way. Shared by every map. */
const VIEW_KEY = 'oil-and-gas-maps:v2:view';
export type ViewChoice = { projection?: 'globe' | 'mercator'; basemap?: BasemapName };
export function loadViewChoice(): ViewChoice {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');
    return {
      projection: v.projection === 'globe' || v.projection === 'mercator' ? v.projection : undefined,
      basemap: BASEMAPS.some(b => b.name === v.basemap) ? v.basemap : undefined,
    };
  } catch { return {}; } // storage blocked (private mode, embeds): just use the map's defaults
}
export function saveViewChoice(change: ViewChoice) {
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ ...loadViewChoice(), ...change })); } catch { /* ignore */ }
}

/** same formula as interim-maps determineZoom(): wider frames start more zoomed in */
export function initialZoom(width: number): number {
  const m = width < 1000 ? 500 : width < 1500 ? 575 : 650;
  return Math.max(0.3, (width - m) / m);
}

export const SPIN = { secondsPerRevolution: 150, maxZoom: 5, slowZoom: 3 };
