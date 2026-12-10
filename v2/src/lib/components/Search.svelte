<script lang="ts">
  // Search box. Enter turns the typed text into a term chip, and a pasted list (commas, semicolons or
  // new lines, e.g. a spreadsheet column of project IDs) becomes chips at once. A unit matches when ANY
  // chip matches, or the text still being typed once it has 3 characters. With config.searchIn, a menu
  // narrows which columns are searched.
  import { untrack } from 'svelte';
  import type { TrackerState } from '../state.svelte';
  let { tracker, placeholder = 'Search plants or companies' }: { tracker: TrackerState; placeholder?: string } = $props();
  // svelte-ignore state_referenced_locally
  const scopes = tracker.config.searchIn ? Object.entries(tracker.config.searchIn) : [];

  // svelte-ignore state_referenced_locally
  let value = $state(tracker.filters.search);
  let scope = $state('');
  let timer = 0;
  // "reset all" clears the box
  $effect(() => { if (tracker.resets) untrack(() => { clearTimeout(timer); value = ''; }); });

  function input() {
    clearTimeout(timer);
    timer = window.setTimeout(() => tracker.setSearch(value.trim()), 300);
  }
  function commit(text: string) {
    clearTimeout(timer);
    value = '';
    tracker.addTerms(text);
  }
  function keydown(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); commit(value); }
    else if (e.key === 'Backspace' && value === '' && tracker.filters.terms.length) tracker.removeTerm(tracker.filters.terms.length - 1);
  }
  function paste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text') ?? '';
    if (/[,;\n]/.test(text)) { e.preventDefault(); commit(text); }
  }
  function setScope() {
    tracker.setSearchIn(scope ? (scopes.find(([label]) => label === scope)?.[1] ?? null) : null);
  }
</script>

<div class="search">
  {#if scopes.length}
    <label class="scope">Search by
      <select bind:value={scope} onchange={setScope}>
        <option value="">all</option>
        {#each scopes as [label] (label)}<option value={label}>{label}</option>{/each}
      </select>
    </label>
  {/if}
  <div class="box">
    {#each tracker.filters.terms as term, i (term)}
      <span class="chip">{term}<button type="button" aria-label={`Remove search term ${term}`} onclick={() => tracker.removeTerm(i)}>×</button></span>
    {/each}
    <input type="search" bind:value oninput={input} onkeydown={keydown} onpaste={paste} {placeholder} aria-label={placeholder}
      title="Press Enter to add several search terms" />
  </div>
</div>

<style>
  .search { display: flex; flex-direction: column; gap: 0.3rem; }
  .scope { display: flex; align-items: center; gap: 0.4rem; font-size: 0.78rem; color: var(--text-muted); }
  select { font: inherit; font-size: 0.82rem; color: var(--text); border: 1px solid var(--border); border-radius: 5px; background: var(--gem-white); padding: 0.15rem 0.3rem; }
  .box {
    display: flex; flex-wrap: wrap; gap: 0.25rem; align-items: center; padding: 0.25rem 0.35rem;
    border: 1px solid var(--border); border-radius: 6px; background: var(--gem-white);
  }
  .box:focus-within { outline: 2px solid var(--interactive); outline-offset: -1px; }
  input { flex: 1; min-width: 7rem; font: inherit; border: 0; outline: 0; padding: 0.2rem 0.25rem; background: none; color: var(--text); }
  .chip {
    display: inline-flex; align-items: center; gap: 0.2rem; background: rgb(1 107 131 / 0.12); color: var(--text);
    border-radius: 999px; padding: 0.05rem 0.2rem 0.05rem 0.55rem; font-size: 0.8rem;
  }
  .chip button { border: 0; background: none; cursor: pointer; font-size: 0.95rem; line-height: 1; color: var(--text-muted); padding: 0 0.2rem; }
  .chip button:hover { color: var(--text); }
</style>
