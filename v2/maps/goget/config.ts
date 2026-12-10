import type { MapConfig } from '../../src/lib/config.ts';
import { COMBINED_SHARED, SOURCES, combinedPrep, combinedData, GEO_FACETS, COMBINED_COLORS } from '../../src/lib/combined.ts';

// Oil and gas extraction areas (GOGET): each field once, as its outline when the database has one,
// otherwise as a point. The two files are rebuilt daily by .github/workflows/build-map-data.yml.
const GOGET_STATUSES = ['operating', 'in-development', 'discovered', 'exploration', 'decommissioning', 'mothballed', 'abandoned', 'cancelled', 'underground gas storage', 'underground carbon storage', 'not found'];

export const config: MapConfig = {
  ...COMBINED_SHARED,
  slug: 'goget',
  title: 'Oil and gas extraction areas',
  data: combinedData({ lines: false }),
  prep: combinedPrep([SOURCES.gogetAreas, SOURCES.gogetPoints], { lines: false }),
  assetLabel: { one: 'extraction area', many: 'extraction areas' },
  plantLabel: { one: 'field', many: 'fields' },
  lines: undefined,
  hover: { id: 'ProjectID', idLabel: 'ProjectID' },
  flag: undefined,
  shapes: undefined,
  color: { field: 'Status', label: 'Status', values: Object.fromEntries(GOGET_STATUSES.map(s => [s, COMBINED_COLORS[s]])) },
  facets: [
    { key: 'status', field: 'Status', label: 'Status', values: GOGET_STATUSES },
    ...GEO_FACETS.map(f => ({ ...f, collapsed: f.key === 'country' })),
  ],
  table: [
    { field: 'PipelineName', label: 'Name', linkField: 'Wiki' },
    { field: 'ProjectID', label: 'ProjectID' },
    { field: 'Owner', label: 'Owner' },
    { field: 'Parent', label: 'Parent' },
    { field: 'Operator', label: 'Operator' },
    { field: 'Status', label: 'Status' },
    { field: 'CountriesOrAreas', label: 'Country/Area(s)' },
    { field: 'StartState/Province', label: 'Subnational unit (province/state)' },
    { field: 'Capacity', label: 'Production', align: 'right' },
    { field: 'CapacityUnits', label: '' },
    { field: 'StartYear1', label: 'Start year', align: 'right' },
  ],
  detail: [
    { field: 'PipelineName', display: 'heading' },
    { field: 'StartLocation', display: 'location' },
    { field: 'Owner', display: 'text', label: 'Owner' },
    { field: 'Parent', display: 'text', label: 'Parent' },
    { field: 'Operator', display: 'text', label: 'Operator' },
    { field: 'ProjectID', display: 'text', label: 'ProjectID' },
    { field: 'FuelType', display: 'text', label: 'Fuel' },
    { field: 'Basin', display: 'text', label: 'Basin' },
    { field: 'DiscoveryYear', display: 'text', label: 'Discovery Year' },
    { field: 'FIDYear', display: 'text', label: 'FID Year' },
    { field: 'StartYear1', display: 'text', label: 'Start Year' },
    { field: 'ProdOil', display: 'join', label: ['Production - Oil', 'Production - Oil'], unit: 'million bbl/y' },
    { field: 'ProdOilYear', display: 'text', label: 'Production Year - Oil' },
    { field: 'ProdGas', display: 'join', label: ['Production - Gas', 'Production - Gas'], unit: 'million m³/y' },
    { field: 'ProdGasYear', display: 'text', label: 'Production Year - Gas' },
    { field: 'LocationAccuracy', display: 'text', label: 'Location Accuracy' },
    { display: 'coordinates' },
  ],
};
