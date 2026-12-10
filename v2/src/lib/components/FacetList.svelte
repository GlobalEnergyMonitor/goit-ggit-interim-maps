<script lang="ts">
  import type { TrackerState } from '../state.svelte';
  import type { FacetConfig } from '../config';
  import { fmtInt, fmtGw } from '../format';
  let { tracker, facet }: { tracker: TrackerState; facet: FacetConfig } = $props();
  // the tracker (and its config) is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const config = tracker.config;

  // svelte-ignore state_referenced_locally
  let open = $state(!facet.collapsed);
  let filter = $state('');
  const values = $derived(tracker.data?.facetValues[facet.key] ?? []);
  const counts = $derived(tracker.counts?.facets[facet.key]);
  const ticked = $derived(tracker.filters.facets[facet.key] ?? []);
  const colors = $derived(facet.field === config.color.field ? config.color.values : null);
  const shown = $derived.by(() => {
    const f = filter.trim().toLowerCase();
    return f ? values.filter(v => (facet.labels?.[v] ?? v).toLowerCase().includes(f)) : values;
  });
  const id = $derived(`facet-${facet.key}`);
  // a section for one kind of unit (facet.scope) has a switch that shows or hides all of them
  const off = $derived(!!facet.scope && tracker.isOff(facet.key));
  const showCap = config.showCapacity !== false;
  // a bar behind each row: its share of the list's largest value (capacity where shown, else units), in
  // the row's own colour, faded. Long searchable lists (countries) go without.
  const measure = (v: string) => { const c = counts?.get(v); return c ? (showCap ? c.mw : c.units) : 0; };
  const barMax = $derived(Math.max(0, ...values.map(measure)));
  // svelte-ignore state_referenced_locally
  const bars = !facet.searchable;
  // the full name over a cut-off one, shown after a short pause
  const TIP_DELAY = 150;
  let tip = $state<{ text: string; x: number; y: number } | null>(null);
  let tipTimer: ReturnType<typeof setTimeout> | undefined;
  function showName(e: MouseEvent) {
    const el = (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.name');
    if (!el || el.scrollWidth <= el.clientWidth) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => {
      const r = el.getBoundingClientRect();
      tip = { text: el.textContent ?? '', x: r.left, y: r.top };
    }, TIP_DELAY);
  }
  function hideName() {
    clearTimeout(tipTimer);
    tip = null;
  }
</script>

<section class="facet">
  <header>
    <button class="toggle" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
      <span class="chev" class:open aria-hidden="true">▸</span>
      {#if facet.shape}<span class={`glyph ${facet.shape}`} aria-hidden="true"></span>{/if}
      {facet.label}
      {#if ticked.length}<span class="badge">{ticked.length}</span>{/if}
    </button>
    {#if ticked.length}<button class="clear" onclick={() => tracker.clearFacet(facet.key)}>clear</button>{/if}
    {#if facet.scope}
      <label class="switch" title={off ? `Show ${facet.label}` : `Hide ${facet.label}`}>
        <input type="checkbox" role="switch" checked={!off} aria-label={`Show ${facet.label}`} onchange={e => tracker.setOff(facet.key, !e.currentTarget.checked)} />
        <span class="track" aria-hidden="true"></span>
      </label>
    {/if}
  </header>
  {#if open}
    <div {id} class:off>
      {#if facet.searchable}
        <input class="filter" type="search" bind:value={filter} placeholder={`Find ${facet.label.toLowerCase()}`} aria-label={`Find ${facet.label}`} />
      {/if}
      <ul class:scroll={facet.searchable} onscroll={hideName}>
        {#each shown as v (v)}
          {@const c = counts?.get(v)}
          {@const on = ticked.includes(v)}
          <li class:zero={counts && !c && !on}>
            <label class:nocap={!showCap} onmouseenter={showName} onmouseleave={hideName}>
              <input type="checkbox" checked={on} onchange={() => tracker.toggle(facet.key, v)} />
              {#if bars}<span class="bar" class:tint={!colors} style:background={colors ? (colors[v] ?? config.color.other ?? '#8f8f8e') : null} style:width={`${barMax > 0 ? (measure(v) / barMax) * 100 : 0}%`}></span>{/if}
              <span class="name">{facet.labels?.[v] ?? v}</span>
              <span class="n">{counts ? fmtInt(c?.units ?? 0) : ''}</span>
              {#if showCap}<span class="mw">{counts ? fmtGw(c?.mw ?? 0, config.capacityUnit) : ''}</span>{/if}
            </label>
          </li>
        {/each}
        {#if !shown.length}<li class="none">No match</li>{/if}
      </ul>
    </div>
  {/if}
</section>
{#if tip}<div class="tip" style:left={`${tip.x}px`} style:top={`${tip.y}px`} aria-hidden="true">{tip.text}</div>{/if}

<style>
  .facet { border-top: 1px solid var(--border); padding: 0.5rem 0; }
  .off { opacity: 0.45; }
  header .clear { margin-left: auto; margin-right: 0.5rem; }
  /* the marker a section's units are drawn with */
  .glyph { flex: none; display: inline-block; width: 0.7rem; height: 0.7rem; background: var(--text-muted); }
  .glyph.circle { border-radius: 50%; }
  .glyph.triangle { clip-path: polygon(50% 0, 100% 100%, 0 100%); }
  .glyph.line { height: 0.18rem; border-radius: 1px; }
  .glyph.area { opacity: 0.45; border-radius: 2px; }
  .switch { position: relative; display: inline-flex; padding: 0; margin: 0; cursor: pointer; grid-template-columns: none; }
  .switch:hover { box-shadow: none; }
  .switch input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .track { width: 1.9rem; height: 1.05rem; border-radius: 999px; background: var(--gem-grey); transition: background 0.15s; position: relative; }
  .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: calc(1.05rem - 4px); height: calc(1.05rem - 4px); border-radius: 50%; background: var(--gem-white); transition: transform 0.15s; }
  .switch input:checked + .track { background: var(--interactive); }
  .switch input:checked + .track::after { transform: translateX(0.85rem); }
  .switch input:focus-visible + .track { outline: 2px solid var(--highlight); outline-offset: 1px; }
  header { display: flex; align-items: center; justify-content: space-between; }
  .toggle {
    background: none; border: 0; padding: 0.15rem 0; cursor: pointer; color: var(--gem-midnight);
    font-weight: 700; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.05em; display: flex; align-items: center; gap: 0.35rem;
    text-align: left;
  }
  .chev { display: inline-block; transition: transform 0.15s; font-size: 0.75rem; }
  .chev.open { transform: rotate(90deg); }
  .badge { background: var(--interactive); color: var(--gem-white); border-radius: 999px; font-size: 0.7rem; padding: 0 0.4rem; letter-spacing: 0; }
  .clear { background: none; border: 0; color: var(--interactive); cursor: pointer; font-size: 0.86rem; text-decoration: underline; }
  .filter { width: 100%; font: inherit; font-size: 0.85rem; margin: 0.35rem 0; padding: 0.3rem 0.5rem; border: 1px solid var(--border); border-radius: 5px; }
  ul { list-style: none; margin: 0.25rem 0 0; padding: 0; }
  ul.scroll { max-height: 16rem; overflow-y: auto; }
  label {
    position: relative; display: grid; grid-template-columns: auto 1fr auto minmax(4.6rem, auto); align-items: center; gap: 0.4rem;
    padding: 0.18rem 0.3rem; margin: 1px 0; cursor: pointer; border-radius: 4px; font-size: 0.93rem;
  }
  label > :not(.bar) { position: relative; }
  label:hover { box-shadow: inset 0 0 0 1px var(--interactive); }
  /* never narrower than a sliver, so a coloured row keeps its colour at any value */
  .bar { position: absolute; left: 0; top: 0; bottom: 0; min-width: 4px; border-radius: 4px; opacity: 0.3; transition: width 0.25s; }
  .bar.tint { background: var(--interactive); opacity: 0.13; min-width: 0; }
  input[type='checkbox'] { accent-color: var(--interactive); margin: 0; }
  label.nocap { grid-template-columns: auto 1fr auto; }
  .name { font-weight: 475; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .n, .mw { font-variant-numeric: tabular-nums; text-align: right; font-size: 0.86rem; white-space: nowrap; }
  .zero { color: var(--text-muted); }
  .zero input { opacity: 0.45; }
  .none { color: var(--text-muted); font-size: 0.9rem; padding: 0.2rem; }
  /* sits exactly over the cut-off name, so the full text reads in place */
  .tip {
    position: fixed; z-index: 50; pointer-events: none; transform: translate(-0.3rem, -0.15rem);
    padding: 0.15rem 0.3rem; background: var(--gem-white); color: var(--text); font-size: 0.93rem;
    border-radius: 4px; box-shadow: var(--shadow); white-space: nowrap;
  }
</style>
