<script lang="ts">
  import ScheduleBadge from './ScheduleBadge.svelte';
  import type { ReminderStripEntry } from '$lib/records/reminders';
  import * as m from '$lib/paraglide/messages.js';

  // LIT-28: per assignee the earliest pending reminder (overdue first, as the repo orders them),
  // after an "All" entry. Each entry links to the list filtered by `scheduled=1` and its assignee.
  let {
    entries,
    hrefFor,
    selected = () => false,
    now,
  }: {
    entries: ReminderStripEntry[];
    /** The list URL an entry selects (`null` = All). */
    hrefFor: (assigneeId: string | null) => string;
    /** Whether the current list is an entry's (marks it `aria-current`). */
    selected?: (assigneeId: string | null) => boolean;
    now?: Date;
  } = $props();
</script>

{#if entries.length}
  <nav aria-label={m.fuzzy_lucky_mink_enchant()} class="flex flex-wrap items-center gap-2 text-sm">
    <span class="text-xs tracking-wide text-stone-500 uppercase"
      >{m.fuzzy_lucky_mink_enchant()}</span
    >
    {#each entries as entry (entry.assigneeId ?? '')}
      {@const current = selected(entry.assigneeId)}
      <!-- hrefFor returns a resolve()-built path with a query string -->
      <!-- eslint-disable svelte/no-navigation-without-resolve -->
      <a
        href={hrefFor(entry.assigneeId)}
        aria-current={current ? 'page' : undefined}
        data-assignee={entry.assigneeId ?? ''}
        class={[
          'inline-flex items-center gap-2 rounded-full border px-2 py-0.5 hover:bg-stone-50',
          current ? 'border-stone-700 bg-stone-100' : 'border-stone-200 bg-white',
        ]}
      >
        <span class="font-medium text-stone-800"
          >{entry.assigneeId === null
            ? m.kind_lime_mayfly_love()
            : (entry.name ?? m.sad_red_warthog_fade())}</span
        >
        <span class="text-xs text-stone-500"
          >{m.arable_spicy_rabbit_drip({ count: entry.count })}</span
        >
        <ScheduleBadge start={entry.start} {now} />
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {/each}
  </nav>
{/if}
