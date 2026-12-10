<script lang="ts" module>
  import type { RendererCreator, RendererTypeInput } from '$lib/render/props';

  export type TableRow = Record<string, unknown> & {
    id: string;
    createdAt: Date | string;
    date?: Date | string | null;
    status: string;
    creator?: RendererCreator | null;
    /** LIT-33: the record's primary image, when its layout has attachments. */
    primaryImageId?: string | null;
    type: RendererTypeInput & { id: string };
  };
</script>

<script lang="ts" generics="T extends TableRow">
  import type { Snippet } from 'svelte';
  import TypeBadge from '$lib/components/TypeBadge.svelte';
  import ProjectChips from '$lib/components/ProjectChips.svelte';
  import ScheduleBadge from '$lib/components/ScheduleBadge.svelte';
  import PrimaryThumb from '$lib/components/PrimaryThumb.svelte';
  import { buildRendererProps } from '$lib/render/props';
  import { distinctTypes, tableCells, tableColumns } from '$lib/records/tableColumns';
  import type { SortBy } from '$lib/records/listQuery';
  import { formatDate } from '$lib/utils/formatDate';
  import * as m from '$lib/paraglide/messages.js';

  // The compact table view (LIT-22): one line per record, the columns its type layout
  // writes to (a mixed-type list shows only the columns every type has in common).
  let {
    rows,
    sortBy,
    hrefFor,
    onopen,
    openLabel,
    actions,
    selected,
    ontoggle,
    ontoggleall,
    selectLabel,
  }: {
    rows: T[];
    sortBy: SortBy;
    hrefFor: (id: string) => string;
    onopen: (e: MouseEvent, id: string) => void;
    openLabel: (row: T) => string;
    /** Per-row controls (LIT-23 Deactivate/Restore) in a last column. */
    actions?: Snippet<[T]>;
    /** Row selection (LIT-26): when given, a checkbox column is shown. */
    selected?: ReadonlySet<string>;
    ontoggle?: (id: string) => void;
    /** Header checkbox: select (or unselect) every loaded row. */
    ontoggleall?: () => void;
    /** Accessible name of a row's checkbox. */
    selectLabel?: (row: T) => string;
  } = $props();

  const allSelected = $derived(
    !!selected && rows.length > 0 && rows.every((r) => selected.has(r.id)),
  );

  const columns = $derived(tableColumns(distinctTypes(rows).map((t) => t.layout)));
</script>

<div class="overflow-x-auto rounded border border-stone-200 bg-white">
  <table class="w-full text-left text-xs" data-testid="record-list-table">
    <thead class="bg-stone-50 text-stone-500">
      <tr>
        {#if selected}
          <th scope="col" class="w-6 px-2 py-1">
            <input
              type="checkbox"
              checked={allSelected}
              aria-label={m.male_fun_scallop_express()}
              onchange={() => ontoggleall?.()}
            />
          </th>
        {/if}
        <th scope="col" class="px-2 py-1 font-medium">{m.many_such_lionfish_enrich()}</th>
        <th scope="col" class="px-2 py-1 font-medium whitespace-nowrap">
          {sortBy === 'date' ? m.noisy_gaudy_firefox_nail() : m.these_patient_hornet_compose()}
        </th>
        {#each columns as col (col.writeTo)}
          <th scope="col" class="px-2 py-1 font-medium">{col.label}</th>
        {/each}
        <th scope="col" class="px-2 py-1 font-medium">{m.away_house_nils_type()}</th>
        <th scope="col" class="px-2 py-1 font-medium">{m.keen_that_weasel_link()}</th>
        {#if actions}
          <th scope="col" class="px-2 py-1 font-medium">
            <span class="sr-only">{m.giant_any_termite_laugh()}</span>
          </th>
        {/if}
      </tr>
    </thead>
    <tbody class="divide-y divide-stone-100">
      {#each rows as row (row.id)}
        {@const values = tableCells(row, row.type)}
        <tr
          class={['hover:bg-stone-50', row.status !== 'ACTIVE' && 'opacity-60 grayscale']}
          data-deleted={row.status !== 'ACTIVE' ? '' : undefined}
        >
          {#if selected}
            <td class="w-6 px-2 py-1">
              <input
                type="checkbox"
                checked={selected.has(row.id)}
                aria-label={selectLabel?.(row)}
                onchange={() => ontoggle?.(row.id)}
              />
            </td>
          {/if}
          <td class="px-2 py-1">
            <!-- href is resolve()-built by the page; a plain click opens the modal -->
            <!-- eslint-disable svelte/no-navigation-without-resolve -->
            <a
              href={hrefFor(row.id)}
              aria-label={openLabel(row)}
              class="inline-flex items-center gap-1 hover:underline"
              onclick={(e) => onopen(e, row.id)}
            >
              <TypeBadge
                code={row.type.code}
                color={row.type.color}
                iconSeed={row.type.iconSeed}
                class="size-4 shrink-0 rounded"
              />
              <span>{row.type.code}</span>
              {#if row.primaryImageId}
                <PrimaryThumb fileId={row.primaryImageId} class="size-6" />
              {/if}
            </a>
            <!-- eslint-enable svelte/no-navigation-without-resolve -->
            {#if row.status === 'ACTIVE' && row.start != null}
              <ScheduleBadge start={row.start} allDay={row.allDay} class="ml-1" />
            {/if}
          </td>
          <td class="px-2 py-1 whitespace-nowrap text-stone-600">
            {formatDate(sortBy === 'date' ? row.date : row.createdAt)}
          </td>
          {#each columns as col (col.writeTo)}
            {@const value = values[col.writeTo]}
            <td class="max-w-xs truncate px-2 py-1 text-stone-800">
              {Array.isArray(value) ? value.join(', ') : (value ?? '')}
            </td>
          {/each}
          <td class="px-2 py-1">
            <ProjectChips projects={buildRendererProps(row, row.type).projects} />
          </td>
          <td class="px-2 py-1 whitespace-nowrap text-stone-600">{row.creator?.name ?? ''}</td>
          {#if actions}
            <td class="px-2 py-1 text-right whitespace-nowrap">{@render actions(row)}</td>
          {/if}
        </tr>
      {:else}
        <tr>
          <td
            colspan={columns.length + 4 + (actions ? 1 : 0) + (selected ? 1 : 0)}
            class="px-2 py-6 text-center text-sm text-stone-400"
          >
            {m.long_red_puma_agree()}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
