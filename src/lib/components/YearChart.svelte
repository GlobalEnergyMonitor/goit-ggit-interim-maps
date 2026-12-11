<script lang="ts">
  // The start-year section of the panel. The bars (YearPlot) follow every other filter; bars outside the
  // chosen range fade. The expand button grows the chart where it is, out over the map and upwards, into
  // a larger version with a y-axis, gridlines and a legend; filtering works the same in both.
  import type { TrackerState } from '../state.svelte';
  import { fmtInt, panelUnit } from '../format';
  import { colorKey } from '../legend';
  import YearPlot, { yearModel } from './YearPlot.svelte';
  let { tracker }: { tracker: TrackerState } = $props();
  // the tracker, its config and its data are fixed once the chart is mounted
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  // svelte-ignore state_referenced_locally
  const m = yearModel(tracker);

  let open = $state(true);
  let hover = $state<number | null>(null);

  /** the hovered bar's totals, and units with no start year (left out once a range is chosen) */
  const sums = $derived.by(() => {
    let none = 0, units = 0, total = 0;
    for (const r of tracker.counts?.years ?? []) {
      if (r.year == null) { none += r.units; continue; }
      if (hover !== null && m.barOf(r.year) === hover) { units += r.units; total += m.useCap ? r.mw : r.units; }
    }
    return { none, units, total };
  });
  const many = (n: number) => (n === 1 ? config.assetLabel.one : config.assetLabel.many);
  const hoverText = $derived.by(() => {
    if (hover === null) return '';
    const [lo, hi] = m.rangeOf(hover);
    return `${lo < m.FROM ? `before ${m.FROM}` : hi}: ${m.useCap ? `${m.fmt(sums.total)} · ` : ''}${fmtInt(sums.units)} ${many(sums.units)}`;
  });
  const what = m.useCap ? panelUnit(config.capacityUnit).name || 'Capacity' : config.assetLabel.many;

  // legend (expanded): the colours present
  const legend = $derived(colorKey(config, new Set((tracker.counts?.years ?? []).filter(r => r.units > 0).map(r => r.value))));

  // ---- expand in place ----
  let section: HTMLElement;
  let card: HTMLElement | undefined = $state();
  let expanded = $state(false);
  let box = $state({ left: 0, top: 0, width: 0, height: 0 });
  let bodyH = $state(0);
  let from = { left: 0, top: 0, width: 0, height: 0 };
  const MS = 220;

  function target() {
    const r = section.getBoundingClientRect();
    from = { left: r.left, top: r.top, width: r.width, height: r.height };
    const width = Math.max(r.width, Math.min(980, innerWidth - r.left - 16));
    const height = Math.min(470, innerHeight - 24);
    // grow upwards from the section's bottom edge, unless that runs off the top
    const top = Math.max(12, Math.min(r.bottom - height, innerHeight - 12 - height));
    return { left: r.left, top, width, height };
  }
  const px = (b: typeof box) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });

  async function expand() {
    box = target();
    expanded = true;
    await Promise.resolve();
    card?.animate([px(from), px(box)], { duration: MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }
  let closing = false;
  function collapse() {
    if (closing) return;
    if (!card) { expanded = false; return; }
    closing = true;
    const r = section.getBoundingClientRect();
    const a = card.animate([px(box), px({ left: r.left, top: r.top, width: r.width, height: r.height })], { duration: MS * 0.8, easing: 'ease-in', fill: 'forwards' });
    a.onfinish = () => { expanded = false; closing = false; };
  }
  function onKey(e: KeyboardEvent) { if (expanded && e.key === 'Escape') collapse(); }
  // a press anywhere outside the expanded chart closes it (the press still does its own thing)
  function onPress(e: PointerEvent) { if (expanded && card && !card.contains(e.target as Node)) collapse(); }
  function onResize() { if (expanded) box = target(); }
</script>

<svelte:window onkeydown={onKey} onresize={onResize} onpointerdowncapture={onPress} />

<section class="facet" bind:this={section}>
  <header>
    <button class="toggle" aria-expanded={open} aria-controls="facet-start-year" onclick={() => (open = !open)}>
      <span class="chev" class:open aria-hidden="true">▸</span>
      Start year
    </button>
    <span class="actions">
      {#if tracker.filters.years}<button class="clear" onclick={() => tracker.setYears(null)}>clear</button>{/if}
      {#if open}<button class="icon expand" onclick={expand} aria-label="Expand the start year chart" title="Expand">⤢</button>{/if}
    </span>
  </header>
  {#if open}
    <div id="facet-start-year">
      <p class="line">
        {#if hover !== null && !expanded}{hoverText}
        {:else if tracker.filters.years}<strong>{m.rangeText(tracker.filters.years)}</strong>
        {:else}{what} by start year · drag to filter{/if}
      </p>
      <YearPlot {tracker} {m} height={96} bind:hover />
      {#if tracker.filters.years && sums.none > 0}
        <p class="note">{fmtInt(sums.none)} {many(sums.none)} without a start year not shown</p>
      {/if}
    </div>
  {/if}
</section>

{#if expanded}
  <div class="card" bind:this={card} style:left={`${box.left}px`} style:top={`${box.top}px`} style:width={`${box.width}px`} style:height={`${box.height}px`}
    role="dialog" aria-label="Start year chart, expanded">
    <header>
      <h2>Start year</h2>
      <span class="actions">
        {#if tracker.filters.years}<button class="clear" onclick={() => tracker.setYears(null)}>clear</button>{/if}
        <button class="icon" onclick={collapse} aria-label="Shrink the start year chart" title="Shrink (Esc)">⤢</button>
      </span>
    </header>
    <p class="line">
      {#if hover !== null}{hoverText}
      {:else if tracker.filters.years}<strong>{m.rangeText(tracker.filters.years)}</strong>
        {#if sums.none > 0}<span class="muted"> · {fmtInt(sums.none)} {many(sums.none)} without a start year not shown</span>{/if}
      {:else}{what} by start year · drag to filter{/if}
    </p>
    <ul class="legend">
      {#each legend as l (l.color)}<li><span class="dot" style:background={l.color}></span>{l.label}</li>{/each}
    </ul>
    <div class="body" bind:clientHeight={bodyH}>
      {#if bodyH > 40}<YearPlot {tracker} {m} height={bodyH} big bind:hover />{/if}
    </div>
  </div>
{/if}

<style>
  .facet { border-top: 1px solid var(--border); padding: 0.5rem 0; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .toggle {
    background: none; border: 0; padding: 0.15rem 0; cursor: pointer; color: var(--gem-midnight);
    font-weight: 700; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.05em; display: flex; align-items: center; gap: 0.35rem;
  }
  .chev { display: inline-block; transition: transform 0.15s; font-size: 0.75rem; }
  .chev.open { transform: rotate(90deg); }
  .actions { display: flex; align-items: center; gap: 0.5rem; }
  .clear { background: none; border: 0; color: var(--interactive); cursor: pointer; font-size: 0.86rem; text-decoration: underline; }
  .icon {
    background: none; border: 1px solid var(--border); border-radius: 5px; color: var(--interactive); cursor: pointer;
    font-size: 0.95rem; line-height: 1; padding: 0.2rem 0.35rem;
  }
  .icon:hover { background: rgb(1 107 131 / 0.07); }
  .line { margin: 0.3rem 0 0.2rem; font-size: 0.86rem; min-height: 1.2em; font-variant-numeric: tabular-nums; }
  .note, .muted { color: var(--text-muted); }
  .note { margin: 0.2rem 0 0; font-size: 0.82rem; }

  .card {
    position: fixed; z-index: 40; background: var(--gem-white); border-radius: 8px; box-shadow: 0 6px 28px rgb(0 36 48 / 0.35);
    padding: 0.75rem 1rem 0.6rem; display: flex; flex-direction: column; overflow: hidden;
  }
  h2 { margin: 0; font-size: 0.95rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--gem-midnight); }
  .legend { list-style: none; margin: 0.15rem 0 0.4rem; padding: 0; display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; font-size: 0.82rem; }
  .legend li { display: flex; align-items: center; gap: 0.35rem; }
  .dot { width: 0.7rem; height: 0.7rem; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.25); }
  .body { flex: 1; min-height: 0; }

  /* a phone: the panel is a drawer, with no map beside it to grow over */
  @media (max-width: 700px) { .expand { display: none; } }
</style>
