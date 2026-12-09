<script lang="ts">
  import { onMount } from 'svelte';
  import { scheduleState } from '$lib/records/schedule';
  import { formatScheduled, SSR_TIME_ZONE } from '$lib/utils/zone';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import * as m from '$lib/paraglide/messages.js';

  // LIT-28: a record's schedule state (upcoming / overdue) as colour plus text, with the
  // start time in the browser's zone. Renders nothing without a valid `start`.
  let {
    start,
    allDay = false,
    now,
    class: cls = '',
  }: {
    start: unknown;
    allDay?: unknown;
    /** Overrides the clock (tests). */
    now?: Date;
    class?: string;
  } = $props();

  // Server-rendered text uses Europe/Riga; after hydration the browser's own zone takes over,
  // so the first client render matches the server's.
  let hydrated = $state(false);
  onMount(() => {
    hydrated = true;
  });

  const value = $derived(
    start instanceof Date || typeof start === 'string' ? (start as Date | string) : null,
  );
  const schedule = $derived(scheduleState(value, now));
  const when = $derived(
    formatScheduled(value, {
      allDay: allDay === true,
      locale: getLocale(),
      timeZone: hydrated ? undefined : SSR_TIME_ZONE,
    }),
  );
</script>

{#if schedule}
  <span
    data-schedule={schedule}
    class={[
      'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs whitespace-nowrap',
      schedule === 'overdue' ? 'bg-red-100 text-red-800' : 'bg-sky-100 text-sky-800',
      cls,
    ]}
  >
    <span class="font-medium"
      >{schedule === 'overdue' ? m.spicy_real_ox_cut() : m.stale_broad_flea_feel()}</span
    >
    {#if when}<span>· {when}</span>{/if}
  </span>
{/if}
