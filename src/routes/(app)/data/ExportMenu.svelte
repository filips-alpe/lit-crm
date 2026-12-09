<script lang="ts">
  import { resolve } from '$app/paths';
  import { m } from '$lib/paraglide/messages.js';
  import { EXPORT_ROW_CAP, exportSearch, type ExportFormat } from '$lib/records/export/limits';

  // LIT-27: download the current list (the URL's params) as CSV or XLSX. Above the row
  // cap the menu says so in the page instead of offering a download the server refuses.
  let {
    search,
    count,
    cap = EXPORT_ROW_CAP,
  }: { search: URLSearchParams; count: number; cap?: number } = $props();

  const formats: { format: ExportFormat; label: () => string }[] = [
    { format: 'csv', label: m.simple_spare_starfish_dazzle },
    { format: 'xlsx', label: m.upper_sour_liger_enchant },
  ];
</script>

<details class="relative">
  <summary
    class="cursor-pointer list-none rounded border border-stone-300 px-2 py-0.5 text-stone-700 hover:bg-stone-100"
  >
    {m.active_seemly_sloth_support()}
  </summary>
  <div
    class="absolute right-0 z-10 mt-1 flex w-max max-w-xs flex-col rounded border border-stone-200 bg-white py-1 shadow"
  >
    {#if count > cap}
      <p role="status" class="px-3 py-1 text-amber-800">
        {m.zesty_last_larva_cheer({ cap, count })}
      </p>
    {:else}
      {#each formats as f (f.format)}
        <!-- resolve() gives the route; the list's query string is appended, which resolve() can't express -->
        <!-- eslint-disable svelte/no-navigation-without-resolve -->
        <a
          href={resolve('/(app)/data/export') + exportSearch(search, f.format)}
          download
          class="px-3 py-1 text-stone-700 hover:bg-stone-100">{f.label()}</a
        >
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {/each}
    {/if}
  </div>
</details>
