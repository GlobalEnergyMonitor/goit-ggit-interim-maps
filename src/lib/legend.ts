import type { MapConfig } from './config';

/** the colour key: one entry per colour, values sharing a colour named together, with their facet labels.
 *  `present` limits it to values that occur. */
export function colorKey(config: MapConfig, present?: Set<string>): { color: string; label: string }[] {
  const labels = config.facets.find(f => f.field === config.color.field)?.labels ?? {};
  const other = config.color.other ?? '#8f8f8e';
  const byColor = new Map<string, string[]>();
  for (const [v, c] of Object.entries(config.color.values)) {
    if (!present || present.has(v)) byColor.set(c, [...(byColor.get(c) ?? []), labels[v] ?? v]);
  }
  const others = present ? [...present].filter(v => !(v in config.color.values)) : [];
  if (others.length) byColor.set(other, [...(byColor.get(other) ?? []), ...others]);
  return [...byColor].map(([color, names]) => ({ color, label: names.join(' / ') }));
}
