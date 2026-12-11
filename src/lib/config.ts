// Types for a map's config.ts. Kept free of runtime imports so the Node prep script can import
// config files directly (Node strips the TypeScript types).

export interface PrepConfig {
  /** CSV or GeoJSON (by extension) published upstream; `npm run prep` reads this unless given --source.
   *  GeoJSON features' properties are the columns; lon/lat fall back to the point geometry. */
  source: string | string[];
  lon: string;
  lat: string;
  capacity: string;
  /** groups units into plants; becomes the integer `pid` used for fast distinct plant counts */
  projectId: string;
  /** country column; values may be `sep`-separated for cross-border units */
  country: { field: string; sep: string };
  /** columns folded together into each search column (name -> source columns) */
  search: Record<string, string[]>;
  /** extra source columns kept in the core file (facets, colour); lon/lat/capacity are always kept */
  core: string[];
  /** sort order of the file: chosen for compression (see spikes/data) */
  sortBy: string[];
  /** source columns dropped entirely (duplicates of others) */
  drop: string[];
  /** GeoJSON polygons (e.g. mine outlines) become an outlines file drawn under their plant's circle,
   *  not units (data.outlines) */
  outlines?: boolean | {
    /** column joining a polygon to its plant's points when that isn't projectId (e.g. projectId is a
     *  derived key the polygons don't have) */
    key: string;
  };
  /** extra columns computed per row from the source columns (e.g. a facet grouping a messy field);
   *  list them in `core` to facet on them */
  derive?: Record<string, (get: (column: string, optional?: boolean) => string) => string>;
  /** GeoJSON lines (e.g. pipeline segments) are units drawn as lines (data.lines), simplified with this
   *  tolerance in degrees (1e-4 is about 10 m) */
  lines?: {
    simplify: number;
    /** decimal places kept in line coordinates (default 5, about 1 m; 6 is about 10 cm) */
    decimals?: number;
    /** also write a light copy (data.linesPreview) the map draws first, while the full lines load */
    preview?: { simplify: number; decimals?: number };
  };
  /** GeoJSON polygons are units in their own right, drawn as filled areas (data.areas), not outlines of a
   *  unit that also has a point: e.g. an extraction area shown as its outline when it has one, else as a point */
  areas?: boolean;
  /** keep an exact copy of the GeoJSON source beside the data (data.source) and each unit's position in
   *  it (core column `src`), for the download buttons */
  keepSource?: boolean;
  /** a numeric `start` core column for the start-year chart (config.startYear): the first four-digit year
   *  1800-2100 in `field`, else none. Left out, with a warning, when fewer than `minCoverage` (default 0.8)
   *  of the units whose status (fields.status) is in `started` have one, so the chart only shows on data
   *  that has start years for what has been built */
  startYear?: { field: string; started?: string[]; minCoverage?: number };
}

export interface DataFiles {
  /** where a deployed build loads the files from:
   *  'repo'   — gzipped copies committed under public/data/<map>/<release>/ (`npm run stage -- <map>`)
   *  'spaces' — `base` on DO Spaces (`npm run upload -- <map>`)
   *  Dev and `npm run preview:local` always use the local `npm run prep` output. */
  source: 'repo' | 'spaces';
  /** base URL ending in '/' for 'spaces'; files below are relative to it */
  base: string;
  core: string;
  detail: string;
  /** only when some unit spans several countries (prep says so): the Country facet then lists a
   *  unit under each of its countries */
  countries?: string;
  /** polygons drawn under the circles (prep.outlines) */
  outlines?: string;
  /** only when some unit spans several regions (prep says so): the Region facet then lists a unit
   *  under each of its regions */
  regions?: string;
  /** line units' geometry (prep.lines) */
  lines?: string;
  /** area units' geometry (prep.areas) */
  areas?: string;
  /** a light copy of the lines, drawn until the full file arrives (prep.lines.preview) */
  linesPreview?: string;
  /** the exact source file (prep.keepSource), for downloads */
  kept?: string;
}

/** A facet in the side panel. `field` is a core column. OR within a facet, AND between facets. */
export interface FacetConfig {
  key: string;
  field: string;
  label: string;
  /** display order; values not listed follow alphabetically. Omit to sort alphabetically. */
  values?: string[];
  /** a filter box above the list (long lists such as countries) */
  searchable?: boolean;
  /** fly the map to the matching points when a value is ticked */
  fitOnSelect?: boolean;
  /** start collapsed */
  collapsed?: boolean;
  /** display text per value, where the raw value reads badly (e.g. 'N/A' -> 'N/A (grinding plants)') */
  labels?: Record<string, string>;
  /** the facet is a section for one kind of unit: it lists and filters only the units whose `field` is
   *  `value` and leaves the rest alone, and it has a switch that shows or hides them all. Several such
   *  facets share one status column, one per tracker on a combined map. */
  scope?: { field: string; value: string };
  /** with scope: start switched off */
  startOff?: boolean;
  /** with scope: the marker these units are drawn with, shown beside the title */
  shape?: 'circle' | 'square' | 'triangle' | 'line' | 'area';
}

/** units drawn as one-size markers of a shape rather than capacity-sized circles (trackers whose
 *  capacities don't compare with the circles') */
export interface ShapeConfig {
  /** core column and value picking the units */
  field: string;
  value: string;
  shape: 'square' | 'triangle';
}

export interface ColorConfig {
  /** core column the circle colour comes from */
  field: string;
  label: string;
  /** value -> css hex colour; order is the legend order */
  values: Record<string, string>;
  /** colour for values not listed */
  other?: string;
}

export interface TableColumn {
  field: string;
  label: string;
  /** render as a link to this column's URL */
  linkField?: string;
  align?: 'right';
  /** number formatting */
  numeric?: boolean;
}

export type DetailItem =
  | { field: string; display: 'heading' }
  | { field: string; display: 'location' }
  /** the project's distinct values with their legend dots */
  | { field: string; display: 'colorcoded'; label: string }
  /** distinct values across the shown units in grey under the heading (e.g. segment names) */
  | { field: string; display: 'subheading' }
  /** distinct values across the shown units, joined. `unitField`: a column whose value follows each one
   *  (e.g. a diameter's unit); `unit`: fixed text after the list (e.g. 'km'); `always`: keep the label
   *  when there is no value, so a missing one is visible */
  | { field: string; display: 'join'; label: [string, string]; unitField?: string; unit?: string; always?: boolean }
  /** the unit's coordinates with a copy button, for a single point */
  | { display: 'coordinates' }
  /** min–max across the project's units */
  | { field: string; display: 'range'; label: [string, string] }
  | { field: string; display: 'text'; label: string }
  /** a JSON list of records in one field (e.g. a plant's capacity by status), as a table:
   *  columns are [record key, heading] pairs */
  | { field: string; display: 'table'; label: string; columns: [string, string][] }
  /** one row per unit of the project (e.g. pipeline segments), when it has several: columns are
   *  [field, heading] pairs; the field 'capacity' shows with its unit */
  | { display: 'units'; label: string; columns: [string, string][] }
  /** text that may hold <a href> links (e.g. attribution); everything else shows as plain text */
  | { field: string; display: 'links'; label?: string };

export interface CircleConfig {
  opacity: number;
  /** px radius for the smallest/largest capacity at zoom <= 1 and at zoom >= 10 */
  minRadius: number;
  maxRadius: number;
  highZoomMinRadius: number;
  highZoomMaxRadius: number;
  /** zoomed out, fade small units by capacity (see CircleStyle.lowZoomFade) */
  lowZoomFade?: { minOpacity: number; fullAt: number; fromZoom: number; toZoom: number };
  /** colour values drawn above all others (e.g. operating); otherwise larger circles are drawn first */
  onTop?: string[];
}

export interface LineConfig {
  /** px width for the smallest/largest capacity at zoom <= 1 and at zoom >= 10 (linear in capacity,
   *  as the old maps; units without capacity get the smallest) */
  minWidth: number;
  maxWidth: number;
  highZoomMinWidth: number;
  highZoomMaxWidth: number;
  opacity: number;
  /** line-name labels from this zoom up */
  labelMinZoom: number;
  /** colour values in draw order, bottom to top; values not listed are drawn under all of these.
   *  Without it, lines are ordered by capacity. */
  sortOrder?: string[];
}

/** The research maps' extras, carried over from the interim maps. */
export interface InterimConfig {
  /** banner title above the data's last-updated time */
  title: string;
  /** what the download buttons call what they download: 'Download routes', 'Download filtered routes' */
  downloadNoun: string;
  /** the full download's label, when not `Download ${downloadNoun}` */
  downloadAllLabel?: string;
}

export interface HoverConfig {
  /** detail column shown in grey under the name (e.g. the segment's name) */
  segment?: string;
  /** detail column shown as `${idLabel}: value` (e.g. ProjectID) */
  id?: string;
  idLabel?: string;
  /** more rows; a unit with no value for one doesn't get that row */
  fields?: { field: string; label: string }[];
}

export type ProjectionName = 'globe' | 'naturalEarth' | 'mercator';

export interface MapConfig {
  slug: string;
  title: string;
  /** data release, e.g. '2026-09'; part of the upload path */
  release: string;
  data: DataFiles;
  prep: PrepConfig;

  /** e.g. { one: 'unit', many: 'units / phases' } */
  assetLabel: { one: string; many: string };
  /** what a project-id groups: { one: 'plant', many: 'plants' } or { one: 'project', many: 'projects' } */
  plantLabel: { one: string; many: string };
  /** unit of the capacity column, as shown (MW is summed in GW in the panel) */
  capacityUnit: string;
  /** false when capacity totals mean nothing (no capacity data, units that don't add up such as
   *  pipeline segments, or mixed units): no totals in the summary, facets or detail */
  showCapacity?: boolean;
  /** with showCapacity false, still show each unit's own capacity in the detail panel; its unit is
   *  `unitField` (a detail column) when units differ by row, else capacityUnit */
  unitCapacity?: {
    unitField?: string;
    /** detail column with the capacity as reported, when the core capacity is a scaled value for sizing */
    valueField?: string;
  };
  /** detail-file columns used by the UI */
  fields: { name: string; url: string; status: string; statusDisplay: string };
  color: ColorConfig;
  facets: FacetConfig[];
  /** show min/max unit capacity in the summary */
  summaryMinMax?: boolean;
  table: TableColumn[];
  detail: DetailItem[];
  /** list the project's capacity by status when it has several units */
  capacityByStatus: boolean;
  /** zoom of the satellite thumbnail for single-location projects */
  satelliteZoom: number;
  circles: CircleConfig;
  /** with data.lines */
  lines?: LineConfig;
  /** zoomBy: added to the width-based starting zoom (e.g. a regional map) */
  view: { projection: ProjectionName; center: [number, number]; spin: boolean; zoomBy?: number };
  /** plant-name labels from this zoom up */
  labelMinZoom: number;
  /** banner with the data's last-updated time, and the download buttons (needs prep.keepSource) */
  interim?: InterimConfig;
  /** clicked and selected units' colour (default GEM orange); keep it apart from every colour in `color` */
  highlightColor?: string;
  /** a popup under the pointer listing the units there */
  hover?: HoverConfig;
  /** a red note in the hover popup and the detail card for units whose `field` is `value` */
  flag?: { field: string; value: string; text: string };
  /** the search box's "search in" choices: label -> search columns (keys of prep.search). Without it the
   *  box searches every search column. */
  searchIn?: Record<string, string[]>;
  /** shaped one-size markers for some units */
  shapes?: ShapeConfig[];
  /** px half-size of shaped markers at zoom <= 1 and at zoom >= 10 (default 2 and 6) */
  shapeRadius?: [number, number];
  /** px around a click or the pointer that counts as on a line (default 5) */
  hitArea?: number;
  /** a start-year chart in the panel (needs prep.startYear): capacity (or units with showCapacity false)
   *  by start year, stacked by the circles' colour field in their colours; drag across it to filter to a
   *  year range */
  startYear?: StartYearConfig;
}

export interface StartYearConfig {
  /** first year with its own bar; earlier years share one 'before' bar (default 1990) */
  from?: number;
  /** the chart goes after this facet (default 'status') */
  after?: string;
}
