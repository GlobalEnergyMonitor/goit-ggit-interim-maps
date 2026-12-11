<script lang="ts">
  // Side panel + main area. The panel collapses on wide screens and becomes a bottom drawer below 700px.
  import type { Snippet } from 'svelte';
  import type { TrackerState } from '../state.svelte';
  import { fmtInt } from '../format';
  let { tracker, panel, footer, main }: { tracker: TrackerState; panel: Snippet; footer: Snippet; main: Snippet } = $props();

  let drawerOpen = $state(false);
</script>

<div class="layout" class:collapsed={tracker.panelHidden}>
  <aside class="panel" class:open={drawerOpen} aria-label="Filters">
    <div class="panel-head">
      <h1>{tracker.config.title}</h1>
      <button class="collapse" onclick={() => (tracker.panelHidden = true)} aria-label="Hide filters">‹</button>
      <button class="drawer-close" onclick={() => (drawerOpen = false)} aria-label="Close filters">×</button>
    </div>
    <div class="panel-body">{@render panel()}</div>
    <div class="panel-foot">{@render footer()}</div>
  </aside>
  <main class="main">
    {@render main()}
    <!-- a phone: the map above the open drawer is dimmed, and a tap there only closes the drawer -->
    {#if drawerOpen}<button class="scrim" onclick={() => (drawerOpen = false)} aria-label="Close filters" tabindex="-1"></button>{/if}
    <!-- a phone: out of the way under an open detail sheet, and above the table in table view -->
    <div class="main-buttons" class:under-sheet={!!tracker.selection && tracker.view === 'map'} class:over-table={tracker.view === 'table'}>
      {#if tracker.panelHidden}<button onclick={() => (tracker.panelHidden = false)} aria-label="Show filters">› Filters</button>{/if}
      <button class="drawer-open" onclick={() => { drawerOpen = true; tracker.keyOpen = false; }}>Filters · {fmtInt(tracker.matched)}</button>
      <button onclick={() => (tracker.view = tracker.view === 'map' ? 'table' : 'map')} aria-pressed={tracker.view === 'table'}>
        {tracker.view === 'map' ? 'Table' : 'Map'}
      </button>
      {#if tracker.view === 'map'}<button class="key-open" onclick={() => (tracker.keyOpen = !tracker.keyOpen)} aria-pressed={tracker.keyOpen}>Key</button>{/if}
    </div>
  </main>
</div>

<style>
  .layout { display: grid; grid-template-columns: 340px 1fr; height: 100%; }
  .layout.collapsed { grid-template-columns: 0 1fr; }
  .layout.collapsed .panel { visibility: hidden; }
  .panel { background: var(--panel-bg); border-right: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .panel-head { display: flex; align-items: flex-start; gap: 0.5rem; padding: 0.85rem 1rem 0.5rem; }
  h1 { font-size: 1.05rem; line-height: 1.25; margin: 0; flex: 1; color: var(--gem-midnight); font-weight: 600; }
  .panel-head button { background: none; border: 0; font-size: 1.3rem; line-height: 1; cursor: pointer; color: var(--gem-midnight); padding: 0 0.25rem; }
  .drawer-close { display: none; }
  .panel-body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 1rem 1rem; display: flex; flex-direction: column; gap: 0.6rem; }
  /* the counts stay in view while the filters scroll above them */
  .panel-foot { flex: none; border-top: 1px solid var(--border); padding: 0.35rem 1rem 0.5rem; }
  .main { position: relative; min-width: 0; overflow: hidden; }
  .main-buttons { position: absolute; top: 10px; left: 10px; z-index: 12; display: flex; gap: 8px; }
  .main-buttons button {
    font: inherit; font-size: 0.8rem; font-weight: 600; border: 0; border-radius: 6px; padding: 0.35rem 0.75rem; cursor: pointer;
    background: var(--gem-white); color: var(--text); box-shadow: var(--shadow);
  }
  .main-buttons button[aria-pressed='true'] { background: var(--interactive); color: var(--gem-white); }
  .drawer-open, .key-open { display: none; }
  .scrim { display: none; }

  @media (max-width: 700px) {
    .layout, .layout.collapsed { grid-template-columns: 1fr; }
    .panel {
      position: fixed; left: 0; right: 0; bottom: 0; height: 75%; z-index: 30; border-radius: 12px 12px 0 0;
      box-shadow: 0 -4px 18px rgb(0 36 48 / 0.3); transform: translateY(105%); transition: transform 0.2s; visibility: visible !important;
    }
    .panel.open { transform: none; }
    .scrim { display: block; position: fixed; inset: 0; z-index: 25; border: 0; padding: 0; background: rgb(0 36 48 / 0.25); cursor: default; }
    .collapse { display: none; }
    .drawer-close { display: block; }
    .drawer-open, .key-open { display: inline-block; }
    /* the map's own buttons take the top edge on a phone */
    .main-buttons { top: auto; bottom: 34px; }
    .main-buttons.under-sheet { display: none; }
    .main-buttons.over-table { top: 10px; bottom: auto; }
    .main-buttons button:first-child:not(.drawer-open) { display: none; }
  }
</style>
