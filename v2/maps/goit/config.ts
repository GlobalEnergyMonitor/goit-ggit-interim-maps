import type { MapConfig } from '../../src/lib/config.ts';
import { PIPELINE_SHARED, PIPELINE_DATA, PIPELINE_COLORS, PIPELINE_STATUSES, pipelinePrep } from '../../src/lib/pipelines.ts';

// Oil and NGL pipelines (GOIT), committed to trackers/goit/ by goit-ggit-data-ops whenever the route files change.
export const config: MapConfig = {
  ...PIPELINE_SHARED,
  slug: 'goit',
  title: 'Oil and NGL pipelines',
  data: PIPELINE_DATA,
  prep: pipelinePrep('goit_map_latest.geojson'),
  color: { field: 'Status', label: 'Status', values: PIPELINE_COLORS },
  facets: [
    { key: 'status', field: 'Status', label: 'Status', values: PIPELINE_STATUSES },
    { key: 'fuel', field: 'Fuel', label: 'Fuel', values: ['Oil', 'NGL'] },
    { key: 'region', field: 'region', label: 'Region', fitOnSelect: true, collapsed: true },
    { key: 'country', field: 'country', label: 'Country/Area', searchable: true, fitOnSelect: true, collapsed: true },
  ],
};
