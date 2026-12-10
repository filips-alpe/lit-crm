<script lang="ts">
  import { page } from '$app/state';
  import { goto, preloadData, pushState } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Calendar from '$lib/components/Calendar.svelte';
  import RecordDetail from '$lib/components/RecordDetail.svelte';
  import ReminderStrip from '$lib/components/ReminderStrip.svelte';
  import Modal from '../data/Modal.svelte';
  import { newRecordSearch } from '$lib/records/calendarView';
  import * as m from '$lib/paraglide/messages.js';
  import { formatDate } from '$lib/utils/formatDate';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  // Open a record in the same history-driven modal /data uses (the [id] load is preloaded into
  // page.state, saves post to /data/[id]?/save).
  async function openRecord(id: string) {
    const href = resolve('/(app)/data/[id]', { id });
    const result = await preloadData(href);
    if (result.type === 'loaded' && result.status === 200) {
      pushState(href, { detail: result.data as App.PageState['detail'] });
    } else {
      await goto(href);
    }
  }

  // A save inside the modal may have moved or recoloured events: refetch when it closes.
  let refreshKey = $state(0);
  let wasOpen = false;
  $effect(() => {
    const open = !!page.state.detail;
    if (wasOpen && !open) refreshKey += 1;
    wasOpen = open;
  });

  // An empty-slot click: one schedulable type goes straight to the form, several ask first.
  let slot = $state<{ date: Date; allDay: boolean } | null>(null);
  function newRecord(typeId: string, at: { date: Date; allDay: boolean }) {
    // resolve()-built path with a query string
    // eslint-disable-next-line svelte/no-navigation-without-resolve
    return goto(resolve('/(app)/record') + newRecordSearch(typeId, at.date, at.allDay));
  }
  function onSlotClick(date: Date, allDay: boolean) {
    const types = data.schedulableTypes;
    if (types.length === 0) return;
    if (types.length === 1) void newRecord(types[0].id, { date, allDay });
    else slot = { date, allDay };
  }

  const stripHref = (assigneeId: string | null) =>
    // resolve()-built path with a query string
    `${resolve('/(app)/calendar')}?assignee=${assigneeId ?? 'all'}`;
  const stripSelected = (assigneeId: string | null) => (data.assignee ?? null) === assigneeId;
</script>

<svelte:head><title>{m.crazy_still_penguin_forgive()}</title></svelte:head>

<div class="mx-auto flex w-full max-w-6xl flex-col gap-3 px-3 py-3 sm:px-5">
  <h2 class="text-lg font-semibold">{m.crazy_still_penguin_forgive()}</h2>

  <ReminderStrip entries={data.strip} hrefFor={stripHref} selected={stripSelected} />

  {#if slot}
    {@const at = slot}
    <div
      role="group"
      aria-label={m.slimy_main_poodle_jolt()}
      class="flex flex-wrap items-center gap-2 rounded border border-stone-200 bg-white p-2 text-sm"
    >
      <span class="font-medium">{m.extra_jumpy_puma_feast({ date: formatDate(at.date) })}</span>
      {#each data.schedulableTypes as type (type.id)}
        <button type="button" class="btn btn-sm" onclick={() => newRecord(type.id, at)}>
          <span
            class="inline-block size-2 rounded-full"
            style:background-color={type.color}
            aria-hidden="true"
          ></span>
          {type.code}
        </button>
      {/each}
    </div>
  {/if}

  <Calendar
    userId={data.userId}
    assignee={data.assignee ?? undefined}
    onEventClick={openRecord}
    {onSlotClick}
    {refreshKey}
  />
</div>

{#if page.state.detail}
  <Modal onclose={() => history.back()}>
    {#key page.state.detail.record.id}
      <RecordDetail {...page.state.detail} onNavigate={openRecord} />
    {/key}
  </Modal>
{/if}
