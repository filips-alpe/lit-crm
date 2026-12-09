<script lang="ts">
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import * as m from '$lib/paraglide/messages.js';
  import { AMOUNT_COLUMNS } from '$lib/fields/amounts';
  import type { ProjectOption, UserOption } from '$lib/forms/recordOptions';
  import {
    activePanelFilters,
    clearPanelHref,
    hrefWith,
    keptParams,
    PANEL_PARAMS,
    SEARCH_PARAMS,
  } from '$lib/records/filterForm';
  import {
    TEXT_FILTER_COLUMNS,
    TEXT_PARAM_PREFIX,
    type AmountColumn,
    type RecordListFilters,
  } from '$lib/records/listQuery';
  import { PERIOD_PRESETS, type DateBasis, type PeriodPreset } from '$lib/records/period';

  interface Props {
    /** The current page URL: its other params survive a filter change. */
    url: URL;
    filters: RecordListFilters;
    typeOptions: Array<{ id: string; code: string }>;
    projectOptions: ProjectOption[];
    userOptions: UserOption[];
  }

  let { url, filters, typeOptions, projectOptions, userOptions }: Props = $props();

  const action = resolve('/(app)/data');

  const presetLabels: Record<PeriodPreset, () => string> = {
    all: m.many_calm_kestrel_sew,
    today: m.front_bad_dachshund_trim,
    yesterday: m.extra_alert_hyena_dig,
    last7: m.dirty_free_moth_believe,
    month: m.sour_free_javelina_swim,
    year: m.awake_dry_ladybug_rest,
    tomorrow: m.trick_busy_kestrel_skip,
    next7: m.lower_giant_clownfish_exhale,
    next30: m.royal_clean_peacock_embrace,
    future: m.glad_wise_swan_startle,
    past: m.low_cool_ladybug_flop,
  };

  const basisLabels: Record<DateBasis, () => string> = {
    date: m.basic_petty_lion_gulp,
    createdAt: m.fuzzy_stale_jackdaw_hush,
  };

  const amountLabels: Record<AmountColumn, () => string> = {
    sum: m.these_grassy_gadfly_clip,
    hours: m.late_elegant_elk_flop,
    total: m.heavy_arable_pigeon_smile,
  };

  const searchKept = $derived(keptParams(url, SEARCH_PARAMS));
  const panelKept = $derived(keptParams(url, PANEL_PARAMS));
  const activeCount = $derived(activePanelFilters(filters));

  // Submit without the empty fields so the URL only names the filters in use.
  // Without JavaScript the native GET submit still works (empty params parse as unset).
  function submitClean(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
    e.preventDefault();
    // A throwaway local, built and serialised in this call: nothing reactive reads it.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(e.currentTarget)) {
      if (typeof value === 'string' && value.trim() !== '') params.append(name, value.trim());
    }
    const qs = params.toString();
    // action is resolve()-built; only the query string is added
    // eslint-disable-next-line svelte/no-navigation-without-resolve
    goto(qs ? `${action}?${qs}` : action, { keepFocus: true });
  }

  const linkCls = (active: boolean) =>
    active
      ? 'rounded-full bg-stone-800 px-2 py-0.5 text-white'
      : 'rounded-full px-2 py-0.5 text-stone-600 hover:bg-stone-200';
</script>

<div class="flex flex-col gap-2 text-xs">
  <form method="GET" {action} role="search" onsubmit={submitClean} class="flex items-center gap-2">
    {#each searchKept as [name, value], i (i)}
      <input type="hidden" {name} {value} />
    {/each}
    <input
      type="search"
      name="q"
      value={filters.search ?? ''}
      aria-label={m.wide_swift_lizard_jest()}
      placeholder={m.noisy_north_halibut_tickle()}
      class="w-full max-w-md rounded border border-stone-300 px-2 py-1 text-sm"
    />
    <button type="submit" class="rounded border border-stone-300 bg-white px-2 py-1 text-sm">
      {m.muddy_cozy_marmot_rise()}
    </button>
  </form>

  <!-- hrefs are the current route with a modified query string, which resolve() can't express -->
  <!-- eslint-disable svelte/no-navigation-without-resolve -->
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
    <nav aria-label={m.caring_stale_jannes_arise()} class="flex flex-wrap items-center gap-1">
      {#each PERIOD_PRESETS as preset (preset)}
        <a
          href={hrefWith(url, { period: preset === 'all' ? null : preset })}
          class={linkCls(filters.period === preset)}
          aria-current={filters.period === preset ? 'true' : undefined}
        >
          {presetLabels[preset]()}
        </a>
      {/each}
    </nav>
    <nav aria-label={m.jolly_fine_gazelle_bend()} class="flex items-center gap-1">
      {#each Object.entries(basisLabels) as [basis, label] (basis)}
        <a
          href={hrefWith(url, { basis: basis === 'date' ? null : basis })}
          class={linkCls(filters.dateBasis === basis)}
          aria-current={filters.dateBasis === basis ? 'true' : undefined}
        >
          {label()}
        </a>
      {/each}
    </nav>
  </div>

  <details open={activeCount > 0} class="rounded border border-stone-200 bg-white">
    <summary class="cursor-pointer px-2 py-1 text-stone-600">
      {m.home_proud_dingo_attend()}
      {#if activeCount > 0}
        <span class="ml-1 rounded-full bg-stone-800 px-1.5 text-white" data-testid="filter-count"
          >{activeCount}</span
        >
      {/if}
    </summary>
    <form
      method="GET"
      {action}
      onsubmit={submitClean}
      class="flex flex-col gap-3 border-t border-stone-200 p-2"
    >
      {#each panelKept as [name, value], i (i)}
        <input type="hidden" {name} {value} />
      {/each}

      <div class="flex flex-wrap gap-3">
        <label class="flex flex-col gap-0.5">
          {m.lazy_tasty_jan_stop()}
          <input
            name="id"
            value={filters.id ?? ''}
            class="rounded border border-stone-300 px-1 py-0.5"
          />
        </label>
        <label class="flex flex-col gap-0.5">
          {m.warm_spry_okapi_ascend()}
          <select name="creator" class="rounded border border-stone-300 px-1 py-0.5">
            <option value="">{m.even_mushy_tadpole_love()}</option>
            {#each userOptions as user (user.id)}
              <option value={user.id} selected={user.id === filters.creatorId}>{user.name}</option>
            {/each}
          </select>
        </label>
        <label class="flex flex-col gap-0.5">
          {m.noisy_small_falcon_mop()}
          <select name="assignee" class="rounded border border-stone-300 px-1 py-0.5">
            <option value="">{m.even_mushy_tadpole_love()}</option>
            {#each userOptions as user (user.id)}
              <option value={user.id} selected={user.id === filters.assigneeId}>{user.name}</option>
            {/each}
          </select>
        </label>
      </div>

      <fieldset class="flex flex-wrap gap-x-3 gap-y-1">
        <legend class="mb-1">{m.vivid_quaint_shell_spin()}</legend>
        {#each typeOptions as type (type.id)}
          <label class="inline-flex items-center gap-1">
            <input
              type="checkbox"
              name="type"
              value={type.id}
              checked={filters.typeIds.includes(type.id)}
            />
            {type.code}
          </label>
        {/each}
      </fieldset>

      {#if projectOptions.length > 0}
        <fieldset class="flex flex-wrap gap-x-3 gap-y-1">
          <legend class="mb-1">{m.bald_brief_alpaca_fry()}</legend>
          {#each projectOptions as project (project.id)}
            <label class="inline-flex items-center gap-1">
              <input
                type="checkbox"
                name="project"
                value={project.id}
                checked={filters.projectIds.includes(project.id)}
              />
              {project.code}
            </label>
          {/each}
        </fieldset>
      {/if}

      <fieldset class="flex flex-wrap gap-3">
        <legend class="mb-1">{m.active_alert_barbel_assure()}</legend>
        {#each TEXT_FILTER_COLUMNS as column (column)}
          <label class="flex flex-col gap-0.5">
            <span class="font-mono">{column}</span>
            <input
              name={TEXT_PARAM_PREFIX + column}
              value={filters.text[column] ?? ''}
              class="w-32 rounded border border-stone-300 px-1 py-0.5"
            />
          </label>
        {/each}
      </fieldset>

      <fieldset class="flex flex-wrap gap-4">
        <legend class="mb-1">{m.male_male_chicken_hint()}</legend>
        {#each AMOUNT_COLUMNS as column (column)}
          <div class="flex items-center gap-1">
            <span>{amountLabels[column]()}</span>
            <input
              type="number"
              step="any"
              name="{column}.min"
              value={filters.amounts[column]?.min ?? ''}
              aria-label={m.every_swift_swallow_drip({ column: amountLabels[column]() })}
              class="w-24 rounded border border-stone-300 px-1 py-0.5"
            />
            <span aria-hidden="true">–</span>
            <input
              type="number"
              step="any"
              name="{column}.max"
              value={filters.amounts[column]?.max ?? ''}
              aria-label={m.spare_civil_weasel_climb({ column: amountLabels[column]() })}
              class="w-24 rounded border border-stone-300 px-1 py-0.5"
            />
          </div>
        {/each}
      </fieldset>

      <div class="flex items-center gap-3">
        <button type="submit" class="rounded bg-stone-800 px-3 py-1 text-white">
          {m.legal_agent_goat_rest()}
        </button>
        {#if activeCount > 0}
          <a href={clearPanelHref(url)} class="underline">{m.zippy_mean_tortoise_grasp()}</a>
        {/if}
      </div>
    </form>
  </details>
  <!-- eslint-enable svelte/no-navigation-without-resolve -->
</div>
