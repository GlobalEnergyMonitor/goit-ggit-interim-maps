<script lang="ts">
  // Every filtered unit, in facetful-grid. Each filter or sort change runs one query for the whole
  // result, and the grid reads the cells it draws straight from the result's columns: no row objects,
  // and nothing left to load while scrolling. The first column is frozen and wraps.
  import { onMount } from 'svelte';
  import { createGrid, type Grid, type Column, type CellValue } from 'facetful-grid';
  import 'facetful-grid/grid.css';
  import type { Result } from 'facetful';
  import type { TrackerState } from '../state.svelte';
  import { fmtCap } from '../format';
  let { tracker }: { tracker: TrackerState } = $props();
  // the tracker (and its config) is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  const cols = config.table;

  let sort: { field: string; desc: boolean } | null = $state(null);
  let el: HTMLDivElement;
  let grid: Grid | undefined;
  let rowCount = $state(0);

  // a phone: a narrower frozen column, leaving room for the others
  const phone = matchMedia('(max-width: 700px)').matches;
  const columns: Column[] = cols.map((c, i) => ({
    title: c.label,
    width: i === 0 ? (phone ? 150 : 260) : c.align === 'right' ? (phone ? 120 : 140) : phone ? 140 : 176,
    frozen: i === 0,
    wrap: i === 0,
    align: c.align,
    kind: c.linkField ? 'link' : undefined,
  }));

  // ---- reading cells from a result's columns ----
  type Reader = (r: number) => CellValue;
  const utf8 = new TextDecoder();
  function reader(res: Result, name: string): Reader {
    const raw = res.columnRaw(name), v = raw.validity;
    const ok = (r: number) => (v[r >> 3] >> (r & 7)) & 1;
    if (raw.codes) { const k = raw.codes; return r => (ok(r) ? res.dictValue(name, k[r]) : null); }
    if (raw.offsets && raw.bytes) { const o = raw.offsets, b = raw.bytes; return r => (ok(r) ? utf8.decode(b.subarray(o[r], o[r + 1])) : null); }
    if (raw.values) { const x = raw.values; return r => (ok(r) ? x[r] : null); }
    return () => null;
  }
  let text: Reader[] = [];
  let href: (Reader | null)[] = [];

  function show(res: Result) {
    text = cols.map(c => {
      const read = reader(res, c.field);
      return c.numeric ? r => { const v = read(r); return typeof v === 'number' ? fmtCap(v) : v; } : read;
    });
    href = cols.map(c => (c.linkField ? reader(res, c.linkField) : null));
    rowCount = res.rowCount;
    grid?.reset(res.rowCount);
  }

  onMount(() => {
    grid = createGrid(el, {
      columns,
      rowHeight: 30,
      text: (r, c) => text[c]?.(r) ?? '',
      href: (r, c) => { const v = href[c]?.(r); return v ? String(v) : null; },
      onHeaderClick(c) {
        const field = cols[c].field;
        sort = sort?.field === field ? (sort.desc ? null : { field, desc: true }) : { field, desc: false };
      },
    });
    (window as any).gemGrid = grid; // for debugging and the preview scripts
    return () => { grid?.destroy(); grid = undefined; };
  });

  // new filters or sort: query the whole result; the last result stays on screen until it arrives
  let seq = 0;
  $effect(() => {
    void tracker.generation;
    const s = sort, data = tracker.data;
    if (!tracker.detailLoaded || !data) return;
    const f = $state.snapshot(tracker.filters) as any;
    const mine = ++seq;
    data.tableResult(f, $state.snapshot(s)).then(res => {
      if (mine !== seq || !grid) return;
      grid.setSort(s && { col: cols.findIndex(c => c.field === s.field), dir: s.desc ? 'desc' : 'asc' });
      show(res);
    }, e => { tracker.error = `Table failed: ${e?.message ?? e}`; });
  });
</script>

<div class="table-view" data-theme="light">
  <div class="grid" bind:this={el}></div>
  {#if !tracker.detailLoaded}
    <p class="msg">Loading table…</p>
  {:else if tracker.matched === 0}
    <p class="msg">No {config.assetLabel.many} match the filters.</p>
  {/if}
</div>

<style>
  .table-view { position: absolute; inset: 0; z-index: 5; background: var(--gem-white); padding-top: 52px; display: flex; flex-direction: column; }
  .grid { flex: 1; min-height: 0; border-top: 1px solid var(--border); }
  .msg { position: absolute; top: calc(52px + 34px); left: 0; margin: 0; padding: 1rem; color: var(--text-muted); }

  /* GEM colours and type on the grid */
  .table-view :global(.fg-grid) {
    --fg-font: 0.82rem/1.3 var(--font);
    --fg-text: var(--text);
    --fg-muted: var(--gem-midnight);
    --fg-bg: var(--gem-white);
    --fg-head-bg: var(--panel-bg);
    --fg-border: var(--border);
    --fg-row-border: #eceee8;
    --fg-col-border: #f1f2ee;
    --fg-hover: #f2f8f9; /* teal at 5% on white, solid: frozen cells take the row colour, so it must hide what scrolls under them */
    --fg-selected: rgb(1 107 131 / 0.13);
    --fg-focus: var(--interactive);
    --fg-link: var(--interactive);
    --fg-loading: #eceee8;
    --fg-frozen-divider: var(--border);
    --fg-pad: 0.6rem;
    --fg-head-h: 34px;
  }
</style>
