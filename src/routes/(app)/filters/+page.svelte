<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import SavedFilterSummary from '$lib/components/SavedFilterSummary.svelte';
  import { MAX_SAVED_FILTER_NAME } from '$lib/records/savedFilters';
  import type { ActionData, PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';

  let { data, form }: { data: PageData; form?: ActionData } = $props();

  const dataHref = resolve('/(app)/data');
  const applyHref = (query: string) => (query ? `${dataHref}?${query}` : dataHref);
  const filtersHref = resolve('/(app)/filters');

  // A failed rename keeps what was typed, on the row it was typed in.
  const typed = (id: string, name: string) =>
    form?.values?.id === id && form.values.name !== undefined ? form.values.name : name;
</script>

<svelte:head><title>{m.white_teal_moth_embrace()}</title></svelte:head>

<h2 class="my-3 text-center text-lg font-semibold">{m.white_teal_moth_embrace()}</h2>

<div class="mx-auto w-full max-w-[820px] px-3 sm:px-4">
  {#if form?.error}
    <div role="alert" class="mb-3 alert alert-error">{form.error}</div>
  {/if}

  <div class="mb-3 flex justify-end text-xs">
    <!-- href is resolve()-built; only a fixed query is added -->
    <!-- eslint-disable svelte/no-navigation-without-resolve -->
    <a
      href={data.includeDeleted ? filtersHref : `${filtersHref}?deleted=1`}
      class={[
        'rounded-full px-2 py-0.5',
        data.includeDeleted ? 'bg-stone-800 text-white' : 'text-stone-600 hover:bg-stone-200',
      ]}
      aria-current={data.includeDeleted ? 'true' : undefined}
    >
      {m.strong_nice_hare_enchant()}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  </div>

  <ul id="SavedFiltersList" class="flex flex-col gap-2">
    {#each data.rows as row (row.id)}
      {@const deleted = row.status === 'INACTIVE'}
      {@const nameError = form?.values?.id === row.id ? form.errors?.name : undefined}
      <li
        class={[
          'flex flex-col gap-2 rounded-xl border border-stone-200 bg-white px-4 py-3',
          deleted && 'opacity-60',
        ]}
        data-testid="saved-filter-row"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class={['text-sm font-semibold', deleted && 'line-through']}>{row.name}</span>
          {#if deleted}
            <span class="rounded bg-red-50 px-1.5 py-0.5 text-xs text-red-600">
              {m.aloof_north_marlin_aim()}
            </span>
          {:else}
            <!-- href is resolve()-built; only the saved query string is added -->
            <!-- eslint-disable svelte/no-navigation-without-resolve -->
            <a href={applyHref(row.query)} class="btn btn-xs">{m.house_happy_albatross_read()}</a>
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
          {/if}
          <form
            method="POST"
            action={deleted ? '?/restore' : '?/delete'}
            use:enhance
            class="ml-auto"
          >
            <input type="hidden" name="id" value={row.id} />
            <input type="hidden" name="version" value={row.version} />
            <button
              class="btn btn-ghost btn-xs"
              aria-label={deleted
                ? m.busy_sound_cobra_work({ name: row.name })
                : m.seemly_away_insect_grasp({ name: row.name })}
            >
              {deleted ? m.busy_low_jellyfish_foster() : m.plane_small_ocelot_jest()}
            </button>
          </form>
        </div>

        <SavedFilterSummary criteria={row.criteria} />

        {#if !deleted}
          <form
            method="POST"
            action="?/rename"
            use:enhance
            class="flex flex-wrap items-start gap-2"
          >
            <input type="hidden" name="id" value={row.id} />
            <input type="hidden" name="version" value={row.version} />
            <label class="flex flex-col gap-1 text-xs">
              <span class="sr-only">{m.these_orange_flea_hack({ name: row.name })}</span>
              <input
                name="name"
                class={['input input-xs', nameError && 'input-error']}
                value={typed(row.id, row.name)}
                maxlength={MAX_SAVED_FILTER_NAME}
                required
                aria-invalid={nameError ? 'true' : undefined}
              />
              {#if nameError}
                <span class="text-red-600">{nameError}</span>
              {/if}
            </label>
            <button class="btn btn-xs">{m.green_chunky_finch_breathe()}</button>
          </form>
        {/if}
      </li>
    {:else}
      <li class="text-center text-sm text-stone-500">{m.grand_key_wren_lock()}</li>
    {/each}
  </ul>
</div>
