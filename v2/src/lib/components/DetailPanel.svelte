<script lang="ts">
  // The plant under a click: its units' details (or a list to choose from when several plants overlap).
  import type { TrackerState } from '../state.svelte';
  import type { Row } from '../data/engine';
  import { MAPBOX_TOKEN } from '../site';
  import { fmtCap, fmtInt } from '../format';
  import { formatCoordinates, copyText } from '../copy';
  let { tracker }: { tracker: TrackerState } = $props();
  // the tracker (and its config) is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const config = tracker.config;

  const sel = $derived(tracker.selection);
  /** every unit of the chosen plant */
  let allRows: Row[] | null = $state.raw(null);
  let loadedPid = -1;

  $effect(() => {
    const pid = sel?.pid;
    if (pid == null || !tracker.data) { allRows = null; loadedPid = -1; return; }
    if (pid === loadedPid) return;
    loadedPid = pid;
    allRows = null;
    tracker.data.project(pid).then(r => { if (loadedPid === pid) allRows = r; });
  });

  // The card describes only the units under the click, not the whole plant (a pipeline can be a
  // network of hundreds of segments), until "show all" is asked for.
  const clicked = $derived.by(() => {
    if (!allRows || !sel || sel.pid == null) return null;
    const hit = new Set(sel.hits);
    const mine = allRows.filter(r => hit.has(Number(r.idx)));
    return mine.length ? mine : allRows;
  });
  const rows = $derived(sel?.showAll ? allRows : clicked);
  const one = (label: string) => label.replace(/s$/, '');

  function nameOf(pid: number) {
    const d = tracker.data!;
    const i = d.unitsOf(pid)[0];
    return d.names?.[i] ?? '…';
  }

  // placeholder values the old maps also hid
  const empty = (v: unknown) => v == null || v === '' || v === 'unknown' || v === 'unknown [unknown %]' || v === 'nan' || v === 'n/a' || v === 'N/A';
  const distinct = (field: string) => [...new Set((rows ?? []).map(r => r[field]).filter(v => !empty(v)))];
  const first = (field: string) => rows?.[0]?.[field];

  function range(field: string): [number, number] | null {
    const vs = (rows ?? []).map(r => r[field]).filter((v): v is number => typeof v === 'number');
    return vs.length ? [Math.min(...vs), Math.max(...vs)] : null;
  }

  function satUrl(rs: Row[]) {
    // line units (pipelines) carry their bbox; points are just lon/lat
    const has = 'x0' in (rs[0] ?? {});
    const w = Math.min(...rs.map(r => Number(has ? r.x0 : r.lon))), e = Math.max(...rs.map(r => Number(has ? r.x1 : r.lon)));
    const s = Math.min(...rs.map(r => Number(has ? r.y0 : r.lat))), n = Math.max(...rs.map(r => Number(has ? r.y1 : r.lat)));
    // a single point gets a fixed zoom; several get their bounding box (padding is only valid then)
    const point = w === e && s === n;
    const where = point ? `${w},${s},${config.satelliteZoom}` : `[${w},${s},${e},${n}]`;
    return `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/${where}/360x260@2x?${point ? '' : 'padding=30&'}attribution=false&logo=false&access_token=${MAPBOX_TOKEN}`;
  }

  const statusOrder = config.facets.find(f => f.field === config.fields.status)?.values ?? [];
  const byStatus = $derived.by(() => {
    const m = new Map<string, { mw: number; n: number }>();
    for (const r of rows ?? []) {
      const s = String(r[config.fields.status] ?? '');
      const e = m.get(s) ?? { mw: 0, n: 0 };
      e.mw += Number(r.capacity ?? 0); e.n++;
      m.set(s, e);
    }
    return [...m.entries()].sort((a, b) => {
      const ia = statusOrder.indexOf(a[0]), ib = statusOrder.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  });

  /** a JSON list of records (e.g. capacity by status): the longest among the project's rows (some
   *  sources repeat the project's list on every unit, some leave it off a few) */
  function records(field: string): Record<string, unknown>[] {
    let best: Record<string, unknown>[] = [];
    for (const r of rows ?? []) {
      const v = r[field];
      if (typeof v !== 'string' || !v.startsWith('[')) continue;
      try {
        const a = JSON.parse(v);
        if (Array.isArray(a) && a.length > best.length) best = a.filter(x => x && typeof x === 'object');
      } catch { /* not a list */ }
    }
    return best;
  }
  /** a table's columns that have a value in some record */
  const filled = (cols: [string, string][], recs: Record<string, unknown>[]) => cols.filter(([k]) => recs.some(r => !empty(r[k])));

  /** split text with <a href="..">..</a> links into parts; only http(s) links become links */
  function linkParts(v: unknown): { text: string; href?: string }[] {
    const s = String(v ?? ''), out: { text: string; href?: string }[] = [];
    const re = /<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi;
    let at = 0, m: RegExpExecArray | null;
    const plain = (t: string) => t.replace(/<[^>]+>/g, '');
    while ((m = re.exec(s))) {
      if (m.index > at) out.push({ text: plain(s.slice(at, m.index)) });
      out.push(/^https?:\/\//.test(m[1]) ? { text: plain(m[2]), href: m[1] } : { text: plain(m[2]) });
      at = re.lastIndex;
    }
    if (at < s.length) out.push({ text: plain(s.slice(at)) });
    return out;
  }
  /** a unit's own capacity with its unit, e.g. '1.2M boe/d' (unitCapacity) */
  function unitCap(r: Row) {
    const vf = config.unitCapacity?.valueField;
    const c = Number(vf ? r[vf] : r.capacity);
    if (!(c > 0)) return 'Not found or N/A';
    const f = config.unitCapacity?.unitField;
    return `${fmtCap(c)} ${f ? (r[f] ?? '') : config.capacityUnit}`.trim();
  }
  const hasUnitsTable = config.detail.some(d => d.display === 'units');
  const isNum = (v: unknown) => v !== '' && v != null && Number.isFinite(Number(v));

  function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && sel) tracker.closeDetail(); }

  // values of a 'join' item, each followed by its unit column's value when it has one
  function joined(d: Extract<typeof config.detail[number], { display: 'join' }>): string[] {
    const out: string[] = [];
    for (const r of rows ?? []) {
      const v = r[d.field];
      if (empty(v) || v === '--') continue;
      const u = d.unitField ? r[d.unitField] : null;
      const t = `${v}${u && !empty(u) ? ` ${String(u).trim()}` : ''}`;
      if (!out.includes(t)) out.push(t);
    }
    return out;
  }
  const locations = $derived(config.detail.flatMap(d => (d.display === 'location' && rows?.[0] && !empty(rows[0][d.field]) ? [String(rows[0][d.field])] : [])));
  const flagged = $derived(!!config.flag && (rows ?? []).some(r => String(r[config.flag!.field] ?? '').trim() === config.flag!.value));
  /** one point in space: every shown unit at the same coordinates, and none of them a line */
  const point = $derived.by(() => {
    const rs = rows ?? [];
    if (!rs.length || rs.some(r => Number(r.line) === 1 || r.lon !== rs[0].lon || r.lat !== rs[0].lat)) return null;
    return formatCoordinates(Number(rs[0].lon), Number(rs[0].lat));
  });

  // ---- drag the card from anywhere that isn't text or a control ----
  let offset = $state({ x: 0, y: 0 });
  let drag: { x: number; y: number; ox: number; oy: number } | null = null;
  $effect(() => { void sel?.pids; offset = { x: 0, y: 0 }; }); // a new click opens the card back in its place
  function dragStart(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('a, button, input, select, table, .selectable')) return;
    drag = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function dragMove(e: PointerEvent) {
    if (drag) offset = { x: drag.ox + e.clientX - drag.x, y: drag.oy + e.clientY - drag.y };
  }
  function dragEnd() { drag = null; }
</script>

<svelte:window onkeydown={onKey} />

{#snippet segmentToggle()}
  {#if allRows && clicked && clicked.length < allRows.length}
    {#if sel?.showAll}
      <button class="seg-toggle" onclick={() => tracker.setShowAll(false)}>show clicked {clicked.length === 1 ? one(config.assetLabel.many) : config.assetLabel.many} only</button>
    {:else}
      <button class="seg-toggle" onclick={() => tracker.setShowAll(true)}>show all {fmtInt(allRows.length)} {config.assetLabel.many}</button>
    {/if}
  {/if}
{/snippet}
{#snippet statusDot(r: Row)}
  {#if config.color.field === config.fields.status}<span class="dot" style:background={config.color.values[String(r[config.fields.status])] ?? config.color.other ?? '#8f8f8e'}></span>{' '}{/if}
{/snippet}

{#if sel}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <aside class="detail" aria-label="Details" style:transform={`translate(${offset.x}px, ${offset.y}px)`}
    onpointerdown={dragStart} onpointermove={dragMove} onpointerup={dragEnd} onpointercancel={dragEnd}>
    <button class="close" aria-label="Close details" onclick={() => tracker.closeDetail()}>×</button>
    {#if sel.pid == null}
      <h2 class="pick-title">{sel.pids.length} {config.plantLabel.many} here. Choose one:</h2>
      {#await tracker.data?.detailReady}
        <p class="muted">Loading names…</p>
      {:then}
        <ul class="pick">
          {#each sel.pids as pid}
            <li><button onclick={() => tracker.choose(pid)}>{nameOf(pid)}</button></li>
          {/each}
        </ul>
      {/await}
    {:else if !rows}
      <p class="muted pad">Loading…</p>
    {:else}
      {@const r0 = rows[0]}
      <div class="sat" style:background-image={`url(${satUrl(rows)})`}>
        {#if sel.pids.length > 1}<button class="back" onclick={() => tracker.backToList()}>‹ All {config.plantLabel.many} here</button>{/if}
        {#if locations.length}<span class="loc">{locations.join(', ')}</span>{/if}
        {#if !empty(r0[config.fields.url])}<a class="more" href={String(r0[config.fields.url])} target="_blank" rel="noopener">More info ↗</a>{/if}
      </div>
      <div class="body">
        {#each config.detail as d}
          {#if d.display === 'heading'}
            <h2 class="selectable">{r0[d.field]}</h2>
            {#if !config.detail.some(x => x.display === 'subheading')}{@render segmentToggle()}{/if}
          {:else if d.display === 'subheading'}
            {@const vs = distinct(d.field)}
            {#if vs.length}<div class="sub selectable">{vs.join('; ')}</div>{/if}
            {@render segmentToggle()}
          {:else if d.display === 'coordinates'}
            {#if point}<p><b>Coordinates:</b> <span class="selectable coords">{point}</span> <button class="copy-button" onclick={e => copyText(e.currentTarget, point!)}>copy</button></p>{/if}
          {:else if d.display === 'colorcoded'}
            <p><b>{d.label}:</b>
              {#each distinct(d.field) as v}
                <span class="tag"><span class="dot" style:background={config.color.values[String(v)] ?? config.color.other ?? '#8f8f8e'}></span>{v}</span>
              {/each}
            </p>
          {:else if d.display === 'join'}
            {@const vs = joined(d)}
            {#if vs.length}<p><b>{vs.length > 1 ? d.label[1] : d.label[0]}:</b> <span class="selectable">{vs.join('; ').replaceAll('_', ' ')}</span>{d.unit ? ` ${d.unit}` : ''}</p>
            {:else if d.always}<p><b>{d.label[0]}:</b></p>{/if}
          {:else if d.display === 'range'}
            {@const rg = range(d.field)}
            {#if rg}<p><b>{rg[0] === rg[1] ? d.label[0] : d.label[1]}:</b> {rg[0] === rg[1] ? rg[0] : `${rg[0]}–${rg[1]}`}</p>{/if}
          {:else if d.display === 'text'}
            {#if !empty(first(d.field))}<p><b>{d.label}:</b> <span class="selectable">{first(d.field)}</span></p>{/if}
          {:else if d.display === 'table'}
            {@const recs = records(d.field)}
            {@const cols = filled(d.columns, recs)}
            {#if recs.length}
              <div class="wide"><table>
                <caption>{d.label}</caption>
                <thead><tr>{#each cols as [, h]}<th>{h}</th>{/each}</tr></thead>
                <tbody>
                  {#each recs as rec}
                    <tr>{#each cols as [k]}<td class:r={isNum(rec[k])}>{isNum(rec[k]) ? fmtCap(Number(rec[k])) : (rec[k] ?? '')}</td>{/each}</tr>
                  {/each}
                </tbody>
              </table></div>
            {/if}
          {:else if d.display === 'links'}
            {#if !empty(first(d.field))}
              <p class="links">{#if d.label}<b>{d.label}:</b> {/if}{#each linkParts(first(d.field)) as part}{#if part.href}<a href={part.href} target="_blank" rel="noopener">{part.text}</a>{:else}{part.text}{/if}{/each}</p>
            {/if}
          {:else if d.display === 'units'}
            {#if rows.length > 1}
              <table>
                <caption>{fmtInt(rows.length)} {d.label}</caption>
                <thead><tr>{#each d.columns as [f, h]}<th class:r={f === 'capacity'}>{h}</th>{/each}</tr></thead>
                <tbody>
                  {#each rows as row}
                    <tr>{#each d.columns as [f]}
                      {#if f === 'capacity'}<td class="r">{unitCap(row)}</td>
                      {:else}<td class:cap={f === config.fields.status || f === config.fields.statusDisplay}>{empty(row[f]) ? '' : row[f]}</td>{/if}
                    {/each}</tr>
                  {/each}
                </tbody>
              </table>
            {/if}
          {/if}
        {/each}

        {#if flagged}<p class="flag-note">{config.flag!.text}</p>{/if}
        {#if config.showCapacity === false}
          {#if rows.length === 1}
            <!-- no capacity line for rows without a unit (e.g. methane plumes: their rate is shown as emissions) -->
            {#if config.unitCapacity && (!config.unitCapacity.unitField || !empty(r0[config.unitCapacity.unitField]))}<p><b>Capacity:</b> {unitCap(r0)}</p>{/if}
            {@const st = r0[config.fields.statusDisplay] ?? r0[config.fields.status]}
            {#if !empty(st)}<p><b>Status:</b> {@render statusDot(r0)}<span>{st}</span></p>{/if}
          {:else if !hasUnitsTable}
            <p><b>Status:</b> {#each distinct(config.fields.statusDisplay) as st, k}{k ? '; ' : ''}{@render statusDot({ [config.fields.status]: st })}<span>{st}</span>{/each}</p>
          {/if}
        {:else if config.capacityByStatus && rows.length > 1}
          <table>
            <caption>{fmtInt(rows.length)} {config.assetLabel.many}</caption>
            <thead><tr><th>Status</th><th class="r">Capacity ({config.capacityUnit})</th><th class="r"># of {config.assetLabel.many}</th></tr></thead>
            <tbody>
              {#each byStatus as [status, v]}
                <tr><td class="cap">{status}</td><td class="r">{v.mw ? fmtCap(v.mw) : 'Not found or N/A'}</td><td class="r">{v.n} of {rows.length}</td></tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <p><b>Capacity:</b> {r0.capacity ? `${fmtCap(Number(r0.capacity))} ${config.capacityUnit}` : 'Not found or N/A'}</p>
          <p><b>Status:</b> <span class="cap">{r0[config.fields.statusDisplay] ?? r0[config.fields.status]}</span></p>
        {/if}
      </div>
    {/if}
  </aside>
{/if}

<style>
  .detail {
    position: absolute; top: 56px; right: 12px; width: min(400px, calc(100% - 24px)); max-height: calc(100% - 110px);
    overflow-y: auto; background: var(--gem-white); border-radius: 8px; box-shadow: 0 4px 18px rgb(0 36 48 / 0.3); z-index: 10;
  }
  .close {
    position: absolute; top: 6px; right: 8px; z-index: 2; width: 28px; height: 28px; border-radius: 50%; border: 0;
    background: rgb(255 255 255 / 0.9); font-size: 1.2rem; line-height: 1; cursor: pointer; color: var(--gem-midnight);
  }
  .sat {
    position: relative; height: 190px; background: var(--gem-grey) center / cover no-repeat; border-radius: 8px 8px 0 0;
    display: flex; flex-direction: column; justify-content: flex-end; padding: 0.6rem; gap: 0.3rem;
  }
  .loc, .more, .back {
    align-self: flex-start; background: rgb(0 36 48 / 0.75); color: var(--gem-white); padding: 0.15rem 0.5rem; border-radius: 4px; font-size: 0.8rem;
  }
  .back { position: absolute; top: 8px; left: 8px; border: 0; cursor: pointer; }
  .more { text-decoration: none; font-weight: 600; }
  .body { padding: 0.75rem 1rem 1rem; }
  h2 { font-size: 1.15rem; margin: 0 0 0.5rem; color: var(--gem-midnight); padding-right: 1.5rem; }
  p { margin: 0.2rem 0; font-size: 0.88rem; }
  .cap::first-letter { text-transform: uppercase; }
  .detail { cursor: grab; touch-action: none; }
  .selectable, .detail table { cursor: auto; user-select: text; }
  .sub { color: #9aa5a8; font-weight: 500; margin: -0.3rem 0 0.4rem; font-size: 0.92rem; }
  /* pale forest green, so the toggle stands out from the grey segment names */
  .seg-toggle { display: block; background: none; border: 0; padding: 0; margin: 0 0 0.5rem; cursor: pointer; font: inherit; font-size: 0.85rem; color: #5c9b6b; text-decoration: underline; }
  .coords { font-variant-numeric: tabular-nums; }
  p .dot { display: inline-block; }
  .tag { display: inline-flex; align-items: center; gap: 0.25rem; margin-right: 0.6rem; }
  .dot { width: 0.65rem; height: 0.65rem; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.25); }
  table { width: 100%; border-collapse: collapse; margin-top: 0.6rem; font-size: 0.82rem; }
  caption { text-align: left; font-weight: 600; padding-bottom: 0.25rem; }
  th, td { padding: 0.25rem 0.3rem; border-bottom: 1px solid var(--border); text-align: left; }
  th { font-weight: 600; font-size: 0.75rem; color: var(--text-muted); }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .muted { color: var(--text-muted); }
  .wide { overflow-x: auto; }
  .wide table { min-width: max-content; }
  .links { color: var(--text-muted); font-size: 0.8rem; margin-top: 0.5rem; }
  .pad, .pick-title { padding: 1rem 2.5rem 0 1rem; }
  .pick-title { font-size: 1rem; margin: 0; }
  .pick { list-style: none; padding: 0.5rem 0.5rem 0.75rem; margin: 0; }
  .pick button {
    width: 100%; text-align: left; background: none; border: 0; padding: 0.4rem 0.5rem; border-radius: 4px; cursor: pointer;
    color: var(--interactive); font-size: 0.9rem;
  }
  .pick button:hover { background: rgb(1 107 131 / 0.08); }
  @media (max-width: 700px) {
    .detail { top: auto; bottom: 0; right: 0; left: 0; width: 100%; max-height: 60%; border-radius: 12px 12px 0 0; }
  }
</style>
