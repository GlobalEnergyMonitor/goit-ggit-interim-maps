// Settings shared by every map.
export const MAPBOX_TOKEN = 'pk.eyJ1IjoiZ2VtdGVhbTEiLCJhIjoiY21la2l0bmQ0MDY1eDJqcHB0cGkyZHh6NyJ9.Mas7dPxjgHVMfdnMvYrJig';
export const MAPBOX_STYLE = 'mapbox://styles/gemteam1/cls98k6sf02li01p2fqtu67lc';

/** same formula as interim-maps determineZoom(): wider frames start more zoomed in */
export function initialZoom(width: number): number {
  const m = width < 1000 ? 500 : width < 1500 ? 575 : 650;
  return Math.max(0.3, (width - m) / m);
}

export const SPIN = { secondsPerRevolution: 150, maxZoom: 5, slowZoom: 3 };
