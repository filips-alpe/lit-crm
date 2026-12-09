<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import * as m from '$lib/paraglide/messages.js';
  import { MAX_SAVED_FILTER_NAME } from '$lib/records/savedFilters';

  interface Props {
    /** The saved filters the user may read (LIT-21). */
    savedFilters: Array<{ id: string; name: string; query: string }>;
    /** The current list query, normalised as a saved filter stores it. */
    currentQuery: string;
    /** The outcome of the last save, if any. */
    result?: {
      savedFilter?: { id: string; name: string };
      error?: string;
      errors?: { name?: string };
      values?: { name?: string };
    } | null;
  }

  let { savedFilters, currentQuery, result = null }: Props = $props();

  const dataHref = resolve('/(app)/data');
  const filtersHref = resolve('/(app)/filters');
  const applyHref = (query: string) => (query ? `${dataHref}?${query}` : dataHref);
  // The action keeps the list's query, so a save without JavaScript lands on the same list.
  const action = $derived(currentQuery ? `?${currentQuery}&/saveFilter` : '?/saveFilter');
  const nameError = $derived(result?.errors?.name);
</script>

<div class="flex flex-wrap items-center gap-2 text-xs">
  <details class="relative">
    <summary class="btn btn-xs">{m.white_teal_moth_embrace()}</summary>
    <ul
      class="absolute z-20 mt-1 flex max-h-72 min-w-48 flex-col overflow-auto rounded border border-stone-200 bg-white py-1 shadow"
      aria-label={m.white_teal_moth_embrace()}
    >
      {#each savedFilters as f (f.id)}
        {@const active = f.query === currentQuery}
        <li>
          <!-- href is resolve()-built; only the saved query string is added -->
          <!-- eslint-disable svelte/no-navigation-without-resolve -->
          <a
            href={applyHref(f.query)}
            class={['block px-3 py-1 hover:bg-stone-100', active && 'font-semibold']}
            aria-current={active ? 'true' : undefined}
          >
            {f.name}
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        </li>
      {:else}
        <li class="px-3 py-1 text-stone-500">{m.grand_key_wren_lock()}</li>
      {/each}
      <li class="mt-1 border-t border-stone-100 pt-1">
        <a href={filtersHref} class="block px-3 py-1 text-stone-600 underline">
          {m.antsy_due_yak_kick()}
        </a>
      </li>
    </ul>
  </details>

  <form method="POST" {action} use:enhance class="flex flex-wrap items-start gap-2">
    <input type="hidden" name="query" value={currentQuery} />
    <label class="flex flex-col gap-1">
      <span class="sr-only">{m.spry_flaky_dingo_pull()}</span>
      <input
        name="name"
        class={['input input-xs', nameError && 'input-error']}
        placeholder={m.spry_flaky_dingo_pull()}
        value={result?.values?.name ?? ''}
        maxlength={MAX_SAVED_FILTER_NAME}
        required
        aria-invalid={nameError ? 'true' : undefined}
      />
      {#if nameError}
        <span class="text-red-600">{nameError}</span>
      {/if}
    </label>
    <button class="btn btn-xs">{m.round_weird_butterfly_enchant()}</button>
  </form>

  {#if result?.savedFilter}
    <span role="status" class="text-green-700">
      {m.tangy_livid_wombat_hint({ name: result.savedFilter.name })}
    </span>
  {:else if result?.error}
    <span role="alert" class="text-red-600">{result.error}</span>
  {/if}
</div>
