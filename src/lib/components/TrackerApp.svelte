<script lang="ts">
  // A whole tracker page: every map's main.ts mounts this with its own config.
  import '../theme/theme.css';
  import type { MapConfig } from '../config';
  import { TrackerState } from '../state.svelte';
  import TrackerLayout from './TrackerLayout.svelte';
  import MapView from './MapView.svelte';
  import Search from './Search.svelte';
  import Summary from './Summary.svelte';
  import FacetList from './FacetList.svelte';
  import YearChart from './YearChart.svelte';
  import DataTable from './DataTable.svelte';
  import DetailPanel from './DetailPanel.svelte';
  import Spinner from './Spinner.svelte';
  import InterimBanner from './InterimBanner.svelte';

  let { config }: { config: MapConfig } = $props();
  // the config is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const tracker = new TrackerState(config);
  (window as any).tracker = tracker; // for the preview scripts
</script>

<TrackerLayout {tracker}>
  {#snippet panel()}
    {#if config.interim}<InterimBanner {tracker} />{/if}
    <Search {tracker} placeholder={`Search ${config.plantLabel.many} or companies`} />
    {#each config.facets as facet (facet.key)}
      <FacetList {tracker} {facet} />
      {#if facet.key === (config.startYear?.after ?? 'status') && tracker.data?.yearSpan}<YearChart {tracker} />{/if}
    {/each}
  {/snippet}
  {#snippet footer()}
    <Summary {tracker} />
  {/snippet}
  {#snippet main()}
    <MapView {tracker} />
    {#if tracker.view === 'table'}<DataTable {tracker} />{/if}
    <DetailPanel {tracker} />
    {#if tracker.loading}<Spinner />{/if}
    {#if tracker.error}<p class="error" role="alert">{tracker.error}</p>{/if}
  {/snippet}
</TrackerLayout>

<style>
  .error {
    position: absolute; bottom: 40px; left: 50%; transform: translateX(-50%); z-index: 25; margin: 0;
    background: var(--highlight); color: var(--gem-white); padding: 0.5rem 0.9rem; border-radius: 6px;
  }
</style>
