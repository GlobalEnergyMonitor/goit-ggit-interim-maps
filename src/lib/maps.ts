// Every map, for the map menu (MapMenu). Keep in step with trackers/ and both index.html pages.
export interface MapLink { slug: string; label: string }

export const MAP_GROUPS: { label: string; maps: MapLink[] }[] = [
  { label: 'Pipelines', maps: [
    { slug: 'goit', label: 'Oil and NGL pipelines' },
    { slug: 'ggit', label: 'Gas pipelines' },
  ] },
  { label: 'Extraction', maps: [
    { slug: 'goget', label: 'Oil and gas extraction areas' },
  ] },
  { label: 'Combined', maps: [
    { slug: 'ggit-goget', label: 'Gas pipelines and extraction areas' },
    { slug: 'ggit-goget-gogpt', label: 'Pipelines, extraction, power plants, and LNG' },
  ] },
];
