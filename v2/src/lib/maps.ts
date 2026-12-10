// Every map, for the map menu (MapMenu). Keep in step with maps/ and index.html.
export interface MapLink { slug: string; label: string }

export const MAP_GROUPS: { label: string; maps: MapLink[] }[] = [
  { label: 'Pipelines', maps: [
    { slug: 'goit', label: 'Oil and NGL pipelines' },
    { slug: 'ggit', label: 'Gas pipelines' },
  ] },
];
