import type { MapConfig } from '../../src/lib/config.ts';
import { COMBINED_SHARED, SOURCES, combinedPrep, combinedData, GEO_FACETS, sections } from '../../src/lib/combined.ts';
import { PIPELINE_TABLE } from '../../src/lib/pipelines.ts';

// Gas pipelines (GGIT) with oil and gas extraction areas (GOGET) laid over them. The extraction areas
// start switched off, as on the interim map.
export const config: MapConfig = {
  ...COMBINED_SHARED,
  slug: 'ggit-goget',
  title: 'Gas pipelines and extraction areas',
  data: combinedData({ lines: true }),
  prep: combinedPrep([SOURCES.pipelines, SOURCES.gogetAreas, SOURCES.gogetPoints], { lines: true }),
  shapes: undefined,
  facets: [...sections(['GGIT', 'GOGET'], ['GGIT', 'GOGET']), ...GEO_FACETS],
  table: PIPELINE_TABLE,
};
