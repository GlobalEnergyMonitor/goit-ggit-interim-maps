<script lang="ts">
  import type { TrackerState } from '../state.svelte';
  import { fmtInt, fmtCap, fmtGw } from '../format';
  let { tracker }: { tracker: TrackerState } = $props();
  // the tracker (and its config) is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  const t = $derived(tracker.counts?.totals);
  // one unit's capacity: MW stays in MW, other units follow the panel (Mtpa for ttpa)
  const minMax = (v: number) => (config.capacityUnit === 'MW' ? `${fmtCap(v)} MW` : fmtGw(v, config.capacityUnit));
</script>

<section class="summary" aria-live="polite">
  <!-- the reset button shares the total's row, so showing it moves nothing below -->
  <div class="top">
    <div class="big">{fmtInt(tracker.matched)}</div>
    {#if tracker.anyFilter}<button class="reset" onclick={() => tracker.clearAll()}>Reset all filters</button>{/if}
  </div>
  <div class="label">{config.assetLabel.many} selected{#if tracker.data && tracker.matched !== tracker.data.n}{' '}<span class="of">of {fmtInt(tracker.data.n)}</span>{/if}</div>
  <dl>
    <div><dt>{config.plantLabel.many}</dt><dd>{t ? fmtInt(t.plants) : '…'}</dd></div>
    {#if config.showCapacity !== false}
      <div><dt>Capacity</dt><dd>{t ? fmtGw(t.mw, config.capacityUnit) : '…'}</dd></div>
    {/if}
    {#if config.summaryMinMax && config.showCapacity !== false}
      <div><dt>Min {config.assetLabel.one}</dt><dd>{t?.min != null ? minMax(t.min) : '…'}</dd></div>
      <div><dt>Max {config.assetLabel.one}</dt><dd>{t?.max != null ? minMax(t.max) : '…'}</dd></div>
    {/if}
  </dl>
</section>

<style>
  .summary { padding: 0.25rem 0; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .reset {
    flex: none; background: none; border: 1px solid var(--interactive); color: var(--interactive); border-radius: 5px;
    padding: 0.25rem 0.6rem; cursor: pointer; font: inherit; font-size: 0.8rem; font-weight: 500;
  }
  .reset:hover { background: rgb(1 107 131 / 0.07); }
  .big { font-size: 1.9rem; font-weight: 600; line-height: 1.1; color: var(--gem-midnight); }
  .label { font-size: 0.85rem; }
  .of { color: var(--text-muted); }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.4rem 1rem; margin: 0.5rem 0 0; }
  dt { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
  dd { margin: 0; font-weight: 600; }
</style>
