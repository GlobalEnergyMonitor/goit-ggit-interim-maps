import type { MapConfig } from '../../src/lib/config.ts';
import { COMBINED_SHARED, SOURCES, combinedPrep, combinedData, GEO_FACETS, sections } from '../../src/lib/combined.ts';
import { PIPELINE_TABLE } from '../../src/lib/pipelines.ts';

// Everything on one map: gas pipelines (GGIT), oil and gas extraction areas (GOGET), oil and gas power
// plants (GOGPT, one unit per generating unit) and LNG terminals (GGIT). Four trackers make a long legend,
// so only the pipelines are switched on at load.
export const config: MapConfig = {
  ...COMBINED_SHARED,
  slug: 'ggit-goget-gogpt',
  title: 'Oil and gas: pipelines, extraction, power plants, LNG',
  data: combinedData({ lines: true }),
  prep: combinedPrep([SOURCES.pipelines, SOURCES.gogetAreas, SOURCES.gogetPoints, SOURCES.plants, SOURCES.lng], { lines: true }),
  facets: [...sections(['GGIT', 'GOGET', 'GOGPT', 'GGIT-LNG'], ['GGIT', 'GOGET', 'GOGPT', 'GGIT-LNG']), ...GEO_FACETS],
  table: PIPELINE_TABLE,
};
