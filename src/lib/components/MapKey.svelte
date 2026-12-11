<script lang="ts">
  // The map's colour key: always on the map on wide screens; on a phone it opens from the Key button.
  import type { TrackerState } from '../state.svelte';
  import { colorKey } from '../legend';
  let { tracker, sized }: { tracker: TrackerState; sized: boolean } = $props();
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  const colors = colorKey(config);
</script>

<aside class="key" class:open={tracker.keyOpen} aria-label="Map key">
  <h3>{config.color.label}</h3>
  <ul>{#each colors as c (c.color)}<li><span class="dot" style:background={c.color}></span>{c.label}</li>{/each}</ul>
  {#if sized}<p>Circle size shows capacity</p>{/if}
</aside>

<style>
  .key {
    position: absolute; left: 10px; bottom: 38px; z-index: 3; max-width: 15rem; max-height: calc(100% - 110px); overflow-y: auto;
    background: rgb(255 255 255 / 0.94); border-radius: 6px; box-shadow: var(--shadow); padding: 0.45rem 0.6rem;
    font-size: 0.78rem; color: var(--text);
  }
  h3 { margin: 0 0 0.25rem; font-size: 0.72rem; font-weight: 600; color: var(--text-muted); }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.15rem; }
  p { margin: 0.4rem 0 0; padding-top: 0.35rem; border-top: 1px solid var(--border); color: var(--text-muted); }
  li { display: flex; align-items: baseline; gap: 0.4rem; line-height: 1.25; }
  .dot { flex: none; width: 0.65rem; height: 0.65rem; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.25); transform: translateY(0.05rem); }

  /* a phone: closed until the Key button opens it, above the buttons */
  @media (max-width: 700px) {
    .key { display: none; bottom: 78px; max-height: calc(100% - 200px); }
    .key.open { display: block; }
  }
</style>
