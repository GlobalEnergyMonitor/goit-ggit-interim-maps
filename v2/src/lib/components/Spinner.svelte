<script lang="ts">
  let { label = 'Loading map data' }: { label?: string } = $props();
</script>

<div class="cover" role="status" aria-live="polite">
  <div class="ring" aria-hidden="true"></div>
  <p>{label}…</p>
</div>

<style>
  .cover {
    position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; align-items: center; justify-content: center;
    background: rgb(255 255 255 / 0.92); gap: 0.75rem;
  }
  .ring { width: 44px; height: 44px; border-radius: 50%; border: 4px solid var(--gem-grey); border-top-color: var(--interactive); animation: spin 0.9s linear infinite; }
  p { margin: 0; font-weight: 500; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
