<script lang="ts" module>
  import type { TrackerState } from '../state.svelte';
  import { fmtInt, fmtGw, panelUnit } from '../format';

  /** the bars of a tracker's start-year chart: shared by the panel chart and its expanded view */
  export function yearModel(tracker: TrackerState) {
    const config = tracker.config;
    const span = tracker.data!.yearSpan!;
    const FROM = config.startYear?.from ?? 1990;
    /** the earliest year of the 'before' bar; any year prep accepts is later */
    const MIN = 1800;
    const first = Math.min(FROM, span[0]);
    const last = Math.max(FROM, span[1]);
    const hasBefore = span[0] < FROM;
    /** bars: index 0 is 'before' when there is one */
    const years: number[] = [];
    for (let y = FROM; y <= last; y++) years.push(y);
    const nBars = years.length + (hasBefore ? 1 : 0);
    const barOf = (y: number) => (y < FROM ? 0 : y - FROM + (hasBefore ? 1 : 0));
    const rangeOf = (b: number): [number, number] =>
      hasBefore && b === 0 ? [MIN, FROM - 1] : [years[b - (hasBefore ? 1 : 0)], years[b - (hasBefore ? 1 : 0)]];
    const useCap = config.showCapacity !== false;
    const fmt = (v: number) => (useCap ? fmtGw(v, config.capacityUnit) : `${fmtInt(v)} ${config.assetLabel.many}`);
    const label = (y: number) => (y < FROM ? `before ${FROM}` : String(y));
    const rangeText = (r: [number, number]) => {
      const lo = Math.max(r[0], first), a = label(lo), b = label(r[1]);
      return lo < FROM && r[1] < FROM ? `before ${FROM}` : a === b ? a : lo < FROM ? `up to ${b}` : `${a}–${b}`;
    };
    const barLabel = (b: number) => label(rangeOf(b)[1]);
    return { FROM, first, years, hasBefore, nBars, barOf, rangeOf, useCap, fmt, rangeText, barLabel };
  }
  export type YearModel = ReturnType<typeof yearModel>;
</script>

<script lang="ts">
  // The bars: capacity (or units) per start year, stacked by the circles' colour field in their colours.
  // Drag across them to filter to a year range; click one bar for a single year (again to clear).
  // `big` adds a y-axis with gridlines, a year label every five years, and a box by the pointer listing
  // the hovered year's values by colour.
  let { tracker, m, height, big = false, hover = $bindable(null) }:
    { tracker: TrackerState; m: YearModel; height: number; big?: boolean; hover?: number | null } = $props();
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  const colors = config.color.values;
  const order = Object.keys(colors);
  const other = config.color.other ?? '#8f8f8e';
  const names = config.facets.find(f => f.field === config.color.field)?.labels ?? {};
  const many = (n: number) => (n === 1 ? config.assetLabel.one : config.assetLabel.many);

  let width = $state(0);
  const AXIS = $derived(big ? 22 : 16), TOP = $derived(big ? 8 : 12), LEFT = $derived(big ? 56 : 0);
  const plotW = $derived(Math.max(0, width - LEFT));
  const plotH = $derived(Math.max(10, height - AXIS - TOP));

  type Seg = { value: string; v: number };
  const bars = $derived.by(() => {
    const out = Array.from({ length: m.nBars }, () => ({ segs: new Map<string, number>(), total: 0, units: 0 }));
    for (const r of tracker.counts?.years ?? []) {
      if (r.year == null) continue;
      const b = out[m.barOf(r.year)];
      if (!b) continue;
      const v = m.useCap ? r.mw : r.units;
      b.segs.set(r.value, (b.segs.get(r.value) ?? 0) + v);
      b.total += v;
      b.units += r.units;
    }
    const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
    return out.map(b => {
      let y0 = 0;
      const segs = [...b.segs].map(([value, v]): Seg => ({ value, v })).sort((a, c) => rank(a.value) - rank(c.value))
        .map(seg => { const s = { seg, y0 }; y0 += seg.v; return s; });
      return { total: b.total, units: b.units, segs };
    });
  });
  // scaled to the tallest single year: the 'before' bar (decades together) is cut at the top when taller
  const rawMax = $derived(Math.max(1e-9, ...bars.filter((_, i) => !(m.hasBefore && i === 0)).map(b => b.total)));
  /** gridlines (big): a 1/2/5 step giving about four lines; the scale tops out at the last one */
  const grid = $derived.by(() => {
    if (!big) return { max: rawMax, lines: [] as number[] };
    const raw = rawMax / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * p).find(s => s >= raw)!;
    const top = Math.ceil(rawMax / step) * step;
    return { max: top, lines: Array.from({ length: Math.round(top / step) + 1 }, (_, k) => k * step) };
  });
  const max = $derived(grid.max);
  const scaleOf = (b: { total: number }) => (b.total > max ? 1 / b.total : 1 / max);
  const bw = $derived(plotW / m.nBars);

  // selection: the filter, or the live drag
  let drag = $state<[number, number] | null>(null);
  let dragFrom: number | null = null;
  const sel = $derived.by((): [number, number] | null => {
    if (drag) return drag;
    const y = tracker.filters.years;
    return y ? [m.barOf(Math.max(y[0], m.first)), m.barOf(y[1])] : null;
  });
  const inSel = (b: number) => !sel || (b >= sel[0] && b <= sel[1]);

  function barAt(e: PointerEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return Math.max(0, Math.min(m.nBars - 1, Math.floor(((e.clientX - r.left - LEFT) / plotW) * m.nBars)));
  }
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    const b = barAt(e);
    dragFrom = b;
    drag = [b, b];
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
  }
  // the pointer, for the breakdown box (big)
  let at = $state({ x: 0, y: 0 });
  function move(e: PointerEvent) {
    const b = barAt(e);
    hover = b;
    if (big) { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); at = { x: e.clientX - r.left, y: e.clientY - r.top }; }
    if (dragFrom !== null) drag = [Math.min(dragFrom, b), Math.max(dragFrom, b)];
  }
  function up() {
    if (dragFrom === null || !drag) return;
    const [lo, hi] = drag;
    dragFrom = null;
    drag = null;
    const cur = tracker.filters.years;
    const next: [number, number] = [m.rangeOf(lo)[0], m.rangeOf(hi)[1]];
    tracker.setYears(cur && lo === hi && cur[0] === next[0] && cur[1] === next[1] ? null : next);
  }
  function cancel() { dragFrom = null; drag = null; }

  const tickEvery = $derived(big && bw * 5 >= 34 ? 5 : 10);
  const ticks = $derived(m.years.filter(y => y % tickEvery === 0));
  const unit = panelUnit(config.capacityUnit);
  const yLabel = (v: number) => (m.useCap ? `${fmtInt(v / unit.per)}${config.capacityUnit === 'MW' ? ' GW' : ''}` : fmtInt(v));
  /** the hovered bar's segments, top of the stack first */
  const tip = $derived.by(() => {
    if (!big || hover === null || drag) return null;
    const b = bars[hover];
    if (!b || b.total <= 0) return null;
    const rows = b.segs.map(({ seg }) => ({ color: colors[seg.value] ?? other, name: names[seg.value] ?? seg.value, value: m.fmt(seg.v) })).reverse();
    const W = 210, left = at.x + 14 + W > width ? at.x - 14 - W : at.x + 14;
    return { title: m.barLabel(hover), rows, total: m.fmt(b.total), units: `${fmtInt(b.units)} ${many(b.units)}`, left: Math.max(0, left), W };
  });
  let tipH = $state(0);
</script>

<div class="plot" bind:clientWidth={width}>
  {#if width}
    <svg
      {width} {height} class:big role="application" aria-label="Start year chart: drag across the bars to filter to a year range"
      onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={cancel} onpointerleave={() => (hover = null)}
    >
      {#if big}
        {#each grid.lines as v (v)}
          {@const y = TOP + plotH - (v / max) * plotH + 0.5}
          <line class="grid" x1={LEFT} x2={width} y1={y} y2={y} />
          <text class="tick" x={LEFT - 6} y={y + 3.5} text-anchor="end">{yLabel(v)}</text>
        {/each}
      {:else}
        <text class="tick" x={m.hasBefore ? bw + 3 : 0} y="9">{m.fmt(max)}</text>
      {/if}
      {#each bars as b, i (i)}
        {@const x = LEFT + i * bw}
        {@const k = scaleOf(b)}
        <g opacity={inSel(i) ? 1 : 0.25}>
          {#each b.segs as { seg, y0 } (seg.value)}
            {@const h = seg.v * k * plotH}
            <rect x={x + 0.5} width={Math.max(0.5, bw - 1)} y={TOP + plotH - y0 * k * plotH - h} height={h} fill={colors[seg.value] ?? other} />
          {/each}
          {#if b.total > max}<path class="cut" d={`M${x - 1},${TOP + 7} l${bw + 2},-3 M${x - 1},${TOP + 11} l${bw + 2},-3`} />{/if}
        </g>
        {#if hover === i}<rect class="hover" x={x} width={bw} y={TOP} height={plotH} />{/if}
      {/each}
      <line class="base" x1={LEFT} x2={width} y1={TOP + plotH + 0.5} y2={TOP + plotH + 0.5} />
      {#if m.hasBefore}<text class="tick" x={LEFT + bw / 2} y={height - 4} text-anchor={big ? 'middle' : 'start'}>&lt;{m.FROM}</text>{/if}
      {#each ticks as y (y)}
        {#if y !== m.FROM || !m.hasBefore}
          {@const tx = LEFT + (m.barOf(y) + 0.5) * bw}
          <!-- a label too near the right edge to centre ends at the edge -->
          <text class="tick" x={Math.min(tx, width - 1)} y={height - 4} text-anchor={tx + 16 > width ? 'end' : 'middle'}>{y}</text>
        {/if}
      {/each}
    </svg>
    {#if tip}
      <div class="tip" bind:clientHeight={tipH} style:left={`${tip.left}px`} style:width={`${tip.W}px`} style:top={`${Math.max(0, Math.min(at.y - 12, height - tipH - 4))}px`} aria-hidden="true">
        <p class="year">{tip.title}</p>
        <ul>
          {#each tip.rows as r (r.name)}<li><span class="dot" style:background={r.color}></span><span class="name">{r.name}</span><span class="v">{r.value}</span></li>{/each}
        </ul>
        {#if tip.rows.length > 1 && m.useCap}<p class="total"><span>Total</span><span class="v">{tip.total}</span></p>{/if}
        <p class="units">{tip.units}</p>
      </div>
    {/if}
  {/if}
</div>

<style>
  .plot { width: 100%; position: relative; }
  .tip {
    position: absolute; z-index: 2; pointer-events: none; background: var(--gem-white); border-radius: 6px;
    box-shadow: var(--shadow); padding: 0.4rem 0.55rem; font-size: 0.8rem; color: var(--text);
  }
  .tip p, .tip ul { margin: 0; padding: 0; }
  .tip .year { font-weight: 600; margin-bottom: 0.2rem; }
  .tip ul { list-style: none; }
  .tip li, .tip .total { display: flex; align-items: baseline; gap: 0.4rem; line-height: 1.45; }
  .tip .name, .tip .total span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tip .v { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tip .dot { flex: none; width: 0.6rem; height: 0.6rem; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.25); }
  .tip .total { border-top: 1px solid var(--border); margin-top: 0.2rem; padding-top: 0.15rem; font-weight: 600; }
  .tip .units { color: var(--text-muted); }
  svg { display: block; cursor: crosshair; user-select: none; touch-action: pan-y; }
  .tick { font-size: 10px; fill: var(--text-muted); font-variant-numeric: tabular-nums; }
  svg.big .tick { font-size: 11.5px; }
  .base { stroke: var(--border); }
  .grid { stroke: var(--border); stroke-dasharray: 2 3; }
  .cut { stroke: var(--panel-bg); stroke-width: 2; fill: none; }
  .hover { fill: rgb(1 107 131 / 0.08); pointer-events: none; }
</style>
