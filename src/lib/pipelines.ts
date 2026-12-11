// What the oil (GOIT) and gas (GGIT) pipeline research maps share. Kept free of runtime imports so the
// Node prep script can import the map configs.
//
// Both read the data-team handoff schema (PipelineName, Status, Wiki, CapacityBOEd, ...) that
// goit-ggit-data-ops commits into trackers/goit/ and trackers/ggit/.
import type { MapConfig, PrepConfig, DetailItem, TableColumn } from './config.ts';

export const MAP_DATA = 'https://raw.githubusercontent.com/GlobalEnergyMonitor/oil-and-gas-maps/main/trackers';

const GREY = '#8f8f8e';
/** status colours of the interim maps; the grey statuses share one legend entry */
export const PIPELINE_COLORS: Record<string, string> = {
  operating: '#4b4b4b', // dark grey
  construction: '#c74a48', // red
  proposed: '#fd7e14', // orange
  shelved: '#fdda0d', // yellow
  mothballed: GREY,
  cancelled: GREY,
  retired: GREY,
  idle: GREY,
  idled: GREY, // the sheet's newer spelling; both are kept so neither loses its place in the list
};
export const PIPELINE_STATUSES = ['operating', 'construction', 'proposed', 'shelved', 'mothballed', 'cancelled', 'retired', 'idle', 'idled'];

/** a plain number, else blank: the sheet writes '--' where there is no capacity */
const numberOrBlank = (v: string) => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? v.trim() : '');

export function pipelinePrep(file: string): PrepConfig {
  return {
    source: `${MAP_DATA}/${file.split('_')[0]}/${file}`,
    // the handoff file has no coordinate columns: prep fills these with each line's midpoint
    lon: 'lon',
    lat: 'lat',
    capacity: 'boed',
    // pieces of one pipeline have different ProjectIDs, so a pipeline is its wiki page; a segment with
    // no wiki page stands alone under its own ProjectID
    projectId: 'pipeline',
    derive: {
      pipeline: get => get('Wiki').trim() || get('ProjectID').trim(),
      boed: get => numberOrBlank(get('CapacityBOEd')),
    },
    country: { field: 'CountriesOrAreas', sep: ';' },
    search: {
      name_s: ['PipelineName'],
      id_s: ['ProjectID'],
      company_s: ['Owner', 'Parent'],
      year_s: ['StartYear1'],
    },
    core: ['Status', 'Fuel'],
    sortBy: ['StartCountryOrArea', 'pipeline', 'ProjectID'],
    drop: ['pipeline'],
    // researchers check routes on these maps: keep every vertex (0 only drops points on a straight run)
    // and draw a 100 m copy first so the map is up before the full lines arrive
    lines: { simplify: 0, decimals: 6, preview: { simplify: 1e-3, decimals: 4 } },
    keepSource: true,
  };
}

export const PIPELINE_TABLE: TableColumn[] = [
  { field: 'PipelineName', label: 'Name', linkField: 'Wiki' },
  { field: 'SegmentName', label: 'Segment' },
  { field: 'ProjectID', label: 'ProjectID' },
  { field: 'Owner', label: 'Owner' },
  { field: 'Parent', label: 'Parent' },
  { field: 'Status', label: 'Status' },
  { field: 'CountriesOrAreas', label: 'Country/Area(s)' },
  { field: 'StartState/Province', label: 'Subnational unit (province/state)' },
  { field: 'Capacity', label: 'Capacity', align: 'right' },
  { field: 'CapacityUnits', label: '' },
  { field: 'StartYear1', label: 'Start year', align: 'right' },
];

export const PIPELINE_DETAIL: DetailItem[] = [
  { field: 'PipelineName', display: 'heading' },
  { field: 'SegmentName', display: 'subheading' },
  { field: 'StartLocation', display: 'location' },
  { field: 'EndLocation', display: 'location' },
  { field: 'Owner', display: 'text', label: 'Owner' },
  { field: 'Parent', display: 'text', label: 'Parent' },
  { field: 'StartYear1', display: 'text', label: 'Start Year' },
  { field: 'Diameter', display: 'join', label: ['Diameter', 'Diameters'], unitField: 'DiameterUnits', always: true },
  { field: 'LengthKnownKm', display: 'join', label: ['Known length', 'Known lengths'], unit: 'km', always: true },
  { field: 'LengthEstimateKm', display: 'join', label: ['Estimated length', 'Estimated lengths'], unit: 'km', always: true },
  { field: 'ProjectID', display: 'join', label: ['ProjectID', 'ProjectIDs'] },
  { field: 'RouteAccuracy', display: 'join', label: ['Route accuracy', 'Route accuracies'] },
  // a map-only column the data-ops export adds when the sheet has it; the row stays hidden until then
  { field: 'RouteCreator', display: 'join', label: ['Route creator', 'Route creators'] },
];

/** everything but the per-map title, source file and facets */
export const PIPELINE_SHARED = {
  release: 'latest',
  assetLabel: { one: 'segment', many: 'segments' },
  plantLabel: { one: 'pipeline', many: 'pipelines' },
  capacityUnit: 'boe/d',
  // segments run end to end, so their capacities don't add up: no totals
  showCapacity: false,
  fields: { name: 'PipelineName', url: 'Wiki', status: 'Status', statusDisplay: 'Status' },
  table: PIPELINE_TABLE,
  detail: PIPELINE_DETAIL,
  capacityByStatus: false,
  satelliteZoom: 10,
  circles: { opacity: 0.85, minRadius: 1, maxRadius: 10, highZoomMinRadius: 4, highZoomMaxRadius: 32 },
  // one width for every line (no capacity scaling); status decides which line is on top
  lines: {
    minWidth: 2, maxWidth: 2, highZoomMinWidth: 3, highZoomMaxWidth: 3, opacity: 0.85, labelMinZoom: 7,
    sortOrder: ['operating', 'shelved', 'proposed', 'construction'],
  },
  view: { projection: 'mercator', center: [0, 20], spin: false },
  labelMinZoom: 9,
  interim: { title: 'Interim map', downloadNoun: 'routes' },
  // magenta: unlike GEM orange, it matches no status colour
  highlightColor: '#FF00FF',
  hover: {
    segment: 'SegmentName',
    id: 'ProjectID',
    idLabel: 'ProjectID',
    fields: [
      { field: 'RouteAccuracy', label: 'Route accuracy' },
      { field: 'RouteCreator', label: 'Route creator' },
    ],
  },
  // RouteCreator = CB marks a route drawn by an AI agent
  flag: { field: 'RouteCreator', value: 'CB', text: 'NOTE: route added by AI' },
  searchIn: {
    'Pipeline name': ['name_s'],
    'Project ID': ['id_s'],
    'Companies': ['company_s'],
    'Start Year': ['year_s'],
  },
  hitArea: 5,
} satisfies Partial<MapConfig>;

export const PIPELINE_DATA = {
  source: 'repo',
  base: '',
  core: 'core.facetful',
  detail: 'detail.facetful',
  countries: 'countries.facetful', // pipelines cross borders
  regions: 'regions.facetful',
  lines: 'lines.geojson',
  linesPreview: 'lines-preview.geojson',
  kept: 'source.geojson',
} satisfies MapConfig['data'];
