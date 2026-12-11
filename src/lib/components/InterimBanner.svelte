<script lang="ts">
  // The research maps' banner: when the map's source files last changed, and downloads of what the map shows, as
  // GeoJSON cut from the exact source file the map was built from: everything, what passes the filters,
  // or the selected plants (a click, or shift/ctrl/cmd-click to gather several).
  import type { TrackerState } from '../state.svelte';
  import { dataUrl, fetchData } from '../data/source';
  let { tracker }: { tracker: TrackerState } = $props();
  // svelte-ignore state_referenced_locally
  const config = tracker.config;
  const interim = config.interim!;
  const canDownload = !!config.data.kept;

  const updated = $derived.by(() => {
    const iso = tracker.manifest?.sourceUpdated;
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d.getTime()) ? d : null;
  });
  const updatedText = $derived(updated?.toLocaleString(undefined,
    { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) ?? '');

  const filtered = $derived(!!tracker.data && tracker.matched < tracker.data.n);
  const selected = $derived(tracker.picked.size > 0);

  let busy = $state('');
  let failed = $state('');

  // the kept source, fetched on the first download and held for the next ones
  let text: Promise<string> | null = null;
  const sourceText = () => (text ??= fetchData(dataUrl(config, 'kept')).then(b => new TextDecoder().decode(b)).catch(e => { text = null; throw e; }));

  /** the source's file name with the last-updated time, local as in the banner:
   *  goit_map_latest_2026-07-15_1544.geojson */
  function stampedName(suffix = '') {
    const base = tracker.manifest?.sourceName || `${config.slug}.geojson`;
    const pad = (n: number) => String(n).padStart(2, '0');
    const d = updated;
    const stamp = d ? `_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}` : '';
    const tail = stamp + (suffix ? `_${suffix}` : '');
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(0, dot) + tail + base.slice(dot) : base + tail;
  }

  function save(body: string, name: string) {
    const url = URL.createObjectURL(new Blob([body], { type: 'application/geo+json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // give the browser time to start the save
  }

  async function download(kind: 'all' | 'filtered' | 'selected') {
    if (busy) return;
    busy = kind; failed = '';
    try {
      const d = tracker.data!, body = await sourceText();
      if (kind === 'all') { save(body, stampedName()); return; } // the file itself, byte for byte
      const keep = new Set<number>();
      for (let i = 0; i < d.n; i++) {
        // selected plants download whole, even where the filters hide some of their units
        const want = kind === 'filtered' ? !tracker.mask || tracker.mask[i] === 1 : tracker.picked.has(d.pid[i]);
        if (want) keep.add(d.src![i]);
      }
      const fc = JSON.parse(body);
      save(JSON.stringify({ type: 'FeatureCollection', features: fc.features.filter((_: unknown, k: number) => keep.has(k)) }), stampedName(kind));
    } catch (e: any) {
      failed = `Download failed: ${e?.message ?? e}`;
    } finally {
      busy = '';
    }
  }
</script>

<section class="interim">
  <div class="banner">
    <div class="title">{interim.title}</div>
    {#if updatedText}<div class="updated">last updated {updatedText}</div>{/if}
  </div>
  {#if canDownload && tracker.data?.src}
    <button onclick={() => download('all')} disabled={!!busy}>{busy === 'all' ? 'Preparing…' : (interim.downloadAllLabel ?? `Download ${interim.downloadNoun}`)}</button>
    {#if filtered}<button onclick={() => download('filtered')} disabled={!!busy}>{busy === 'filtered' ? 'Preparing…' : `Download filtered ${interim.downloadNoun}`}</button>{/if}
    {#if selected}
      <div class="row">
        <button onclick={() => download('selected')} disabled={!!busy}>{busy === 'selected' ? 'Preparing…' : `Download selected ${interim.downloadNoun}`}</button>
        <button class="clear" onclick={() => tracker.clearPicked()} aria-label="Clear the selection" title="Clear the selection">×</button>
      </div>
    {/if}
    {#if failed}<p class="failed" role="alert">{failed}</p>{/if}
  {/if}
</section>

<style>
  /* operating red, as on the interim maps */
  .interim { --red: #c74a48; display: flex; flex-direction: column; gap: 0.35rem; }
  .banner { border: 1px solid var(--red); border-radius: 6px; padding: 0.35rem 0.6rem; color: var(--red); background: var(--gem-white); }
  .title { font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; font-size: 0.85rem; }
  .updated { font-size: 0.78rem; }
  button {
    font: inherit; font-size: 0.82rem; font-weight: 600; text-align: left; cursor: pointer; width: 100%;
    border: 1px solid var(--red); border-radius: 6px; padding: 0.35rem 0.6rem; background: var(--gem-white); color: var(--red);
  }
  button:hover:not(:disabled) { background: var(--red); color: var(--gem-white); }
  button:disabled { opacity: 0.6; cursor: default; }
  .row { display: flex; gap: 0.35rem; }
  .clear { width: auto; flex: none; padding: 0.35rem 0.6rem; }
  .failed { margin: 0; color: var(--red); font-size: 0.8rem; }
</style>
