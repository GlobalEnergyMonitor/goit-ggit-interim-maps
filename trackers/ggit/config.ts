import type { MapConfig } from '../../src/lib/config.ts';
import { PIPELINE_SHARED, PIPELINE_DATA, PIPELINE_COLORS, PIPELINE_STATUSES, pipelinePrep } from '../../src/lib/pipelines.ts';

// Gas pipelines (GGIT), committed to trackers/ggit/ by goit-ggit-data-ops whenever the route files change. Pipelines only:
// LNG terminals are not in this file.
export const config: MapConfig = {
  ...PIPELINE_SHARED,
  slug: 'ggit',
  title: 'GGIT (pipelines)',
  data: PIPELINE_DATA,
  prep: pipelinePrep('ggit_map_latest.geojson'),
  color: { field: 'Status', label: 'Status', values: { ...PIPELINE_COLORS, 'mixed status': '#8f8f8e' } },
  facets: [
    { key: 'status', field: 'Status', label: 'Status', values: [...PIPELINE_STATUSES, 'mixed status'] },
    { key: 'region', field: 'region', label: 'Region', fitOnSelect: true, collapsed: true },
    { key: 'country', field: 'country', label: 'Country/Area', searchable: true, fitOnSelect: true, collapsed: true },
  ],
};
