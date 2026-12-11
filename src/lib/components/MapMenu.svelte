<script lang="ts">
  // Demo: jump to any other map. Off when built with VITE_MAP_MENU=0.
  import { MAP_GROUPS } from '../maps';
  let { slug }: { slug: string } = $props();
  // pages live at trackers/<slug>/, so a sibling map is ../<other>/
  const go = (e: Event) => { location.href = `../${(e.currentTarget as HTMLSelectElement).value}/`; };
</script>

<select value={slug} onchange={go} aria-label="Switch map">
  {#each MAP_GROUPS as g (g.label)}
    <optgroup label={g.label}>
      {#each g.maps as m (m.slug)}<option value={m.slug}>{m.label}</option>{/each}
    </optgroup>
  {/each}
</select>

<style>
  select {
    font: inherit; font-size: 0.8rem; font-weight: 500; color: var(--text); background: var(--gem-white);
    border: 0; border-radius: 6px; box-shadow: var(--shadow); padding: 0.35rem 0.5rem; cursor: pointer; max-width: 12rem;
  }
  select:focus-visible { outline: 2px solid var(--highlight); outline-offset: -2px; }
</style>
