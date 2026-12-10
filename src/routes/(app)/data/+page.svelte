<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { goto, invalidateAll, preloadData, pushState } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { ActionData, PageData } from './$types';
  import RecordRow from '$lib/components/RecordRow.svelte';
  import RecordCard from '$lib/components/RecordCard.svelte';
  import PrimaryThumb from '$lib/components/PrimaryThumb.svelte';
  import RecordDetail from '$lib/components/RecordDetail.svelte';
  import TypeFilterTabs from './TypeFilterTabs.svelte';
  import RecordListFilters from './RecordListFilters.svelte';
  import RecordListTotals from './RecordListTotals.svelte';
  import RecordListTable from './RecordListTable.svelte';
  import SavedFilterBar from './SavedFilterBar.svelte';
  import ExportMenu from './ExportMenu.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import Modal from './Modal.svelte';
  import ReminderStrip from '$lib/components/ReminderStrip.svelte';
  import { isReminderSelected, reminderSearch } from '$lib/records/reminders';
  import RowStatusAction, { type RowStatusResult } from './RowStatusAction.svelte';
  import * as m from '$lib/paraglide/messages.js';
  import { formatDate } from '$lib/utils/formatDate';
  import { PAGE_SIZES, recordListParams } from '$lib/records/listQuery';
  import {
    selectionKey,
    toggleAll,
    toggleId,
    type ResolvedSelection,
  } from '$lib/records/selection';

  let { data, form }: { data: PageData; form?: ActionData } = $props();

  // Open a record in the detail modal via shallow routing — the URL becomes
  // /data/<id> (shareable, back-button closes), with the [id] load data
  // preloaded into page.state. Falls back to a real navigation on miss.
  async function openRecord(id: string) {
    const href = resolve('/(app)/data/[id]', { id }) + page.url.search;
    const result = await preloadData(href);
    if (result.type === 'loaded' && result.status === 200) {
      // href is resolve()-built but carries a query string, which the rule can't verify
      // eslint-disable-next-line svelte/no-navigation-without-resolve
      pushState(href, { detail: result.data as App.PageState['detail'] });
    } else {
      // eslint-disable-next-line svelte/no-navigation-without-resolve
      await goto(href);
    }
  }

  // The row's own link opens the modal; modified clicks keep their native
  // new-tab behaviour.
  function openLink(e: MouseEvent, id: string) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    openRecord(id);
  }

  // Mouse convenience: clicking the row body (outside its own links/buttons) opens
  // the record. Keyboard and assistive tech use the row's link instead.
  function openFromRow(e: MouseEvent, id: string) {
    const target = e.target;
    if (target instanceof Element && target.closest('a, button, input, textarea, select, label'))
      return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    openRecord(id);
  }

  // What a record is, for the accessible names of its controls.
  function rowName(row: Row) {
    return [row.type.code, row.title ?? row.note ?? formatDate(row.createdAt)]
      .filter(Boolean)
      .join(' · ');
  }

  // Accessible name for a row's open link: what the record is, not just "Open record".
  function openLabel(row: Row) {
    return m.basic_mean_mongoose_pinch({ name: rowName(row) });
  }
  const selectLabel = (row: Row) => m.gaudy_dizzy_marten_imagine({ name: rowName(row) });

  // Bulk selection (LIT-26): ids only, kept client-side. It outlives infinite scroll (it is not
  // tied to the loaded rows) and is cleared when the list query changes.
  let selected = $state<ReadonlySet<string>>(new Set());
  let resolved = $state<ResolvedSelection | null>(null);
  let resolving = $state(false);
  let resolveFailed = $state(false);
  let resolveEpoch = 0;
  const selectedIds = $derived([...selected]);
  const queryKey = $derived(selectionKey(page.url.searchParams));
  let selectionQueryKey = '';

  function clearSelection() {
    resolveEpoch += 1;
    selected = new Set();
    resolved = null;
    resolving = false;
    resolveFailed = false;
  }

  $effect(() => {
    if (queryKey !== selectionQueryKey) {
      selectionQueryKey = queryKey;
      untrack(clearSelection);
    }
  });

  function toggleRow(id: string) {
    selected = toggleId(selected, id);
    resolved = null;
  }

  function toggleLoaded() {
    selected = toggleAll(
      selected,
      rows.map((r) => r.id),
    );
    resolved = null;
  }

  async function selectAllMatching() {
    const mine = ++resolveEpoch;
    resolving = true;
    resolveFailed = false;
    try {
      const res = await fetch(`/data/select?${page.url.searchParams}`);
      if (mine !== resolveEpoch) return;
      if (res.status === 401) {
        await goto(resolve('/login'));
        return;
      }
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
        resolveFailed = true;
        return;
      }
      const j = (await res.json()) as ResolvedSelection;
      if (mine !== resolveEpoch) return;
      resolved = j;
      selected = new Set(j.ids);
    } catch {
      if (mine === resolveEpoch) resolveFailed = true;
    } finally {
      if (mine === resolveEpoch) resolving = false;
    }
  }

  // A bulk action changed records: reload the list data (the keyed effect below refreshes the
  // loaded rows) and, when asked, drop the selection.
  async function bulkChanged(options?: { clearSelection?: boolean }) {
    if (options?.clearSelection) clearSelection();
    await invalidateAll();
  }

  function buildHref(overrides: Record<string, string | number | boolean | null>) {
    const url = new URL(page.url);
    for (const [k, v] of Object.entries(overrides)) {
      if (v === null || v === '' || v === false) url.searchParams.delete(k);
      else url.searchParams.set(k, String(v));
    }
    return url.pathname + url.search;
  }

  // Repeating bento pattern: featured (2×2), wide (2×1), tall (1×2), normals.
  const bentoPattern = [
    'sm:col-span-2 sm:row-span-2',
    '',
    '',
    'sm:row-span-2',
    'sm:col-span-2',
    '',
    '',
    '',
  ];

  type Row = (typeof data.rows)[number];
  // svelte-ignore state_referenced_locally
  let rows = $state<Row[]>([...data.rows]);
  let nextPage = $state(2);
  let loading = $state(false);
  let failed = $state(false);
  // A fetch returned nothing new: the server has fewer rows than `total` said.
  let exhausted = $state(false);
  // Bumped when the list changes identity, so a response for the old list is dropped.
  let epoch = 0;
  let intersecting = $state(false);
  let sentinel = $state<HTMLDivElement | null>(null);

  // What makes this a different list (vs. the same list reloaded after a save).
  const listKey = $derived(
    // Every filter and the sort, but not the page: scrolling keeps the same list.
    JSON.stringify([{ ...data.query, page: 0 }, data.view]),
  );
  let loadedKey = '';

  // A filter/sort change starts over from the fresh first page; a reload of the
  // same list (e.g. after saving in the modal) keeps the pages already scrolled
  // in and just refreshes the rows the server returned again.
  $effect(() => {
    if (listKey !== loadedKey) {
      loadedKey = listKey;
      epoch += 1;
      rows = [...data.rows];
      nextPage = 2;
      failed = false;
      exhausted = false;
      loading = false;
    } else {
      const fresh = new Map(data.rows.map((r) => [r.id, r]));
      rows = untrack(() => rows).map((r) => fresh.get(r.id) ?? r);
      // The list may have grown since an empty page stopped loading; try again.
      exhausted = false;
    }
  });

  const hasMore = $derived(rows.length < data.total && !exhausted);

  // A row's Deactivate/Restore (LIT-23) refreshed the page data; rows scrolled in from later
  // pages are not in it, so apply the outcome here: a deactivated row leaves the default list,
  // under "show deleted" it stays with its new status.
  let rowError = $state<string | null>(null);
  async function rowStatusDone(result: RowStatusResult) {
    await tick();
    if ('error' in result) {
      rowError =
        result.error === 'forbidden' ? m.best_slimy_barbel_peek() : m.tame_left_myna_rest();
      return;
    }
    rowError = null;
    if (result.status === 'INACTIVE' && !data.includeDeleted) {
      rows = rows.filter((r) => r.id !== result.id);
    } else {
      const updatedAt = new Date(result.version);
      rows = rows.map((r) => (r.id === result.id ? { ...r, status: result.status, updatedAt } : r));
    }
  }

  async function loadMore() {
    if (loading || !hasMore) return;
    const mine = epoch;
    loading = true;
    failed = false;
    try {
      const params = recordListParams({ ...data.query, page: nextPage });
      const res = await fetch(`/data/records?${params}`);
      if (mine !== epoch) return;
      if (res.status === 401) {
        await goto(resolve('/login'));
        return;
      }
      if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
        failed = true;
        return;
      }
      const j = (await res.json()) as { rows: Row[] };
      if (mine !== epoch) return;
      // Offset paging can repeat a row if one was inserted meanwhile; keep ids unique.
      const seen = new Set(rows.map((r) => r.id));
      const fresh = j.rows.filter((r) => !seen.has(r.id));
      rows = [...rows, ...fresh];
      nextPage += 1;
      // Rows deleted since `total` was counted leave a gap that would refetch forever.
      if (j.rows.length === 0) exhausted = true;
    } catch {
      if (mine === epoch) failed = true;
    } finally {
      if (mine === epoch) loading = false;
    }
  }

  $effect(() => {
    if (!sentinel) return;
    const obs = new IntersectionObserver(
      (entries) => {
        intersecting = !!entries[0]?.isIntersecting;
      },
      { rootMargin: '1200px' },
    );
    obs.observe(sentinel);
    return () => {
      obs.disconnect();
      intersecting = false;
    };
  });

  // Keep fetching while the sentinel is in view — guarantees a buffer of
  // off-screen rows even when the user scrolls past the trigger zone faster
  // than a single fetch can complete.
  $effect(() => {
    if (intersecting && hasMore && !loading && !failed) loadMore();
  });
</script>

{#snippet openable(row: Row, cls: string)}
  <!-- Clicking the row body is a mouse shortcut; the link below is the real,
       keyboard-reachable control (visible on focus) with a per-record name. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class={['relative cursor-pointer', cls, row.status !== 'ACTIVE' && 'opacity-60 grayscale']}
    data-deleted={row.status !== 'ACTIVE' ? '' : undefined}
    onclick={(e) => openFromRow(e, row.id)}
  >
    <input
      type="checkbox"
      class="absolute top-1.5 left-1.5 z-10"
      checked={selected.has(row.id)}
      aria-label={selectLabel(row)}
      onchange={() => toggleRow(row.id)}
    />
    <div class="flex h-full items-stretch gap-2">
      <div class="h-full min-w-0 flex-1">
        {#if data.view === 'grid'}
          <RecordCard {row} type={row.type} />
        {:else}
          <RecordRow {row} type={row.type} />
        {/if}
      </div>
      {#if row.primaryImageId}
        <PrimaryThumb
          fileId={row.primaryImageId}
          class={data.view === 'grid' ? 'my-1 mr-1 w-20 self-stretch' : 'size-10 self-center'}
        />
      {/if}
    </div>
    <!-- href is resolve()-built but the shallow-route click is intercepted above -->
    <!-- eslint-disable svelte/no-navigation-without-resolve -->
    <a
      href={resolve('/(app)/data/[id]', { id: row.id }) + page.url.search}
      aria-label={openLabel(row)}
      class="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-1 focus-visible:right-1 focus-visible:z-10 focus-visible:rounded focus-visible:bg-white focus-visible:px-2 focus-visible:py-0.5 focus-visible:text-xs focus-visible:shadow focus-visible:ring-2 focus-visible:ring-stone-400"
      onclick={(e) => openLink(e, row.id)}
    >
      {m.stock_tidy_scallop_nurture()}
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {#if row.canWrite}
      <div class="absolute right-1 bottom-1 z-10 rounded bg-white/80">
        <RowStatusAction {row} name={openLabel(row)} ondone={rowStatusDone} />
      </div>
    {/if}
  </div>
{/snippet}

<svelte:head><title>{m.tame_short_weasel_compose()}</title></svelte:head>

<div class="flex w-full flex-col gap-3 px-4 py-3 sm:px-6">
  {#if data.handedTo}
    <p
      role="status"
      class="rounded border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"
    >
      {data.handedTo.name
        ? m.new_extra_myna_foster({ name: data.handedTo.name })
        : m.awful_brief_mole_boil()}
    </p>
  {/if}
  <TypeFilterTabs
    options={data.typeOptions}
    activeId={data.typeFilter?.id ?? null}
    hrefFor={(id) => buildHref({ type: id, page: 1 })}
  />

  <RecordListFilters
    url={page.url}
    filters={data.query}
    typeOptions={data.typeOptions}
    projectOptions={data.projectOptions}
    userOptions={data.userOptions}
  />

  <SavedFilterBar savedFilters={data.savedFilters} currentQuery={data.currentQuery} result={form} />

  <ReminderStrip
    entries={data.reminders}
    hrefFor={(id) => page.url.pathname + reminderSearch(page.url.searchParams, id)}
    selected={(id) => isReminderSelected(page.url.searchParams, id)}
  />

  <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
    <span class="flex flex-wrap items-center gap-2">
      <RecordListTotals totals={data.totals} />
      <ExportMenu search={page.url.searchParams} count={data.totals.count} />
      {#if data.correspondentFilter}
        <!-- href is the current route with a modified query string, which resolve() can't express -->
        <!-- eslint-disable svelte/no-navigation-without-resolve -->
        <a
          href={buildHref({ correspondent: null, page: 1 })}
          class="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 hover:bg-amber-200"
          title={m.full_cute_chipmunk_amaze()}
        >
          <span class="text-sm leading-none">{data.correspondentFilter}</span>
          <span aria-hidden="true">×</span>
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {/if}
    </span>
    <div class="flex flex-wrap items-center gap-3">
      <!-- href is the current route with a modified query string, which resolve() can't express -->
      <!-- eslint-disable svelte/no-navigation-without-resolve -->
      <span class="inline-flex items-center gap-1">
        {m.proud_witty_parrot_conquer()}
        <a
          href={buildHref({ by: data.sortBy === 'date' ? null : 'date', page: 1 })}
          class="underline"
          data-testid="sort-by"
        >
          {data.sortBy === 'date' ? m.minor_red_clownfish_zoom() : m.curly_caring_earthworm_fear()}
        </a>
      </span>
      <a
        href={buildHref({ sort: data.sort === 'old' ? null : 'old', page: 1 })}
        class="underline"
        title={m.fun_wise_vole_cry()}
      >
        {data.sort === 'old' ? m.raw_helpful_pelican_agree() : m.flaky_clear_hedgehog_snip()}
      </a>
      <span class="inline-flex items-center gap-1" data-testid="page-size">
        {m.bright_cool_chicken_sway()}
        {#each PAGE_SIZES as size (size)}
          <a
            href={buildHref({ size: size === PAGE_SIZES[0] ? null : size, page: 1 })}
            class={[
              'rounded px-1',
              data.query.pageSize === size ? 'bg-stone-200 text-stone-800' : 'underline',
            ]}
            aria-current={data.query.pageSize === size ? 'page' : undefined}
          >
            {size}
          </a>
        {/each}
      </span>
      <a href={buildHref({ deleted: data.includeDeleted ? null : 1, page: 1 })} class="underline">
        {data.includeDeleted ? m.tangy_equal_ibex_scoop() : m.strong_nice_hare_enchant()}
      </a>
      <span class="inline-flex overflow-hidden rounded border border-stone-300">
        <a
          href={buildHref({ view: null, page: 1 })}
          class="px-2 py-0.5 {data.view === 'list'
            ? 'bg-stone-200 text-stone-800'
            : 'bg-white hover:bg-stone-50'}"
          aria-current={data.view === 'list' ? 'page' : undefined}
        >
          {m.patient_salty_hyena_comfort()}
        </a>
        <a
          href={buildHref({ view: 'grid', page: 1 })}
          class="border-l border-stone-300 px-2 py-0.5 {data.view === 'grid'
            ? 'bg-stone-200 text-stone-800'
            : 'bg-white hover:bg-stone-50'}"
          aria-current={data.view === 'grid' ? 'page' : undefined}
        >
          {m.candid_lower_oryx_arise()}
        </a>
        <a
          href={buildHref({ view: 'table', page: 1 })}
          class="border-l border-stone-300 px-2 py-0.5 {data.view === 'table'
            ? 'bg-stone-200 text-stone-800'
            : 'bg-white hover:bg-stone-50'}"
          aria-current={data.view === 'table' ? 'page' : undefined}
        >
          {m.patient_brief_shrimp_yell()}
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </span>
    </div>
  </div>

  <SelectionBar
    ids={selectedIds}
    total={data.total}
    search={page.url.searchParams.toString()}
    {resolved}
    {resolving}
    failed={resolveFailed}
    onselectall={selectAllMatching}
    onclear={clearSelection}
    onchanged={bulkChanged}
    list={data.bulk}
  />
  {#if rowError}
    <p
      role="alert"
      class="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
    >
      {rowError}
    </p>
  {/if}

  {#if data.view === 'table'}
    <RecordListTable
      {rows}
      sortBy={data.sortBy}
      hrefFor={(id) => resolve('/(app)/data/[id]', { id }) + page.url.search}
      onopen={openLink}
      {openLabel}
      {selected}
      ontoggle={toggleRow}
      ontoggleall={toggleLoaded}
      {selectLabel}
    >
      {#snippet actions(row)}
        <RowStatusAction {row} name={openLabel(row)} ondone={rowStatusDone} />
      {/snippet}
    </RecordListTable>
  {:else if data.view === 'grid'}
    <div
      class="grid grid-flow-row-dense auto-rows-[7rem] grid-cols-1 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10"
    >
      {#each rows as row, i (row.id)}
        <div class={['sm:col-span-2', bentoPattern[i % bentoPattern.length]]}>
          {@render openable(row, 'h-full rounded')}
        </div>
      {:else}
        <div class="col-span-full py-6 text-center text-sm text-stone-400">
          {m.long_red_puma_agree()}
        </div>
      {/each}
    </div>
  {:else}
    <div class="divide-y divide-stone-200 rounded border border-stone-200 bg-white">
      {#each rows as row (row.id)}
        {@render openable(row, 'pl-7 hover:bg-stone-50')}
      {:else}
        <div class="px-2 py-6 text-center text-sm text-stone-400">{m.long_red_puma_agree()}</div>
      {/each}
    </div>
  {/if}

  <!-- The live region stays mounted so screen readers announce its changes. -->
  <div role="status">
    {#if hasMore}
      <div bind:this={sentinel} class="py-6 text-center text-xs text-stone-400">
        {#if failed}
          <span class="mr-2 text-red-700">{m.lazy_stale_frog_climb()}</span>
          <button type="button" class="underline" onclick={loadMore}>
            {m.short_chunky_zebra_offer()}
          </button>
        {:else}
          {loading ? m.curly_blue_mongoose_loop() : ''}
        {/if}
      </div>
    {:else if rows.length > 0}
      <div class="py-4 text-center text-xs text-stone-400">{m.jolly_nice_robin_fetch()}</div>
    {/if}
  </div>
</div>

{#if page.state.detail}
  <Modal onclose={() => history.back()}>
    <!-- Keyed: the form and relation options are captured once per record. -->
    {#key page.state.detail.record.id}
      <RecordDetail {...page.state.detail} onNavigate={openRecord} />
    {/key}
  </Modal>
{/if}
