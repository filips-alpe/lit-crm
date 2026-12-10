<script lang="ts">
  import { bulkActions } from '$extensions/recordActions';
  import type { BulkContext } from '$lib/extensions/types';
  import type { ResolvedSelection } from '$lib/records/selection';
  import * as m from '$lib/paraglide/messages.js';

  // The bar shown while records are ticked on /data (LIT-26). It only reports and resolves the
  // selection; what can be done to it is whatever is registered for the `bulk` placement.
  let {
    ids,
    total,
    search,
    resolved,
    resolving,
    failed,
    onselectall,
    onclear,
    onchanged,
    list,
  }: {
    ids: string[];
    /** How many records the current list query matches in all. */
    total: number;
    /** The list's query string, handed to the bulk actions. */
    search: string;
    /** The last "select all matching" answer, for the cap message. */
    resolved: ResolvedSelection | null;
    resolving: boolean;
    failed: boolean;
    onselectall: () => void;
    onclear: () => void;
    onchanged: (options?: { clearSelection?: boolean }) => void;
    list?: BulkContext;
  } = $props();

  const actions = bulkActions();
  const count = $derived(ids.length);
  const canSelectAll = $derived(total > count && !resolving && !(resolved && !resolved.truncated));
</script>

{#if count > 0}
  <section
    aria-label={m.mean_arable_scallop_chop()}
    class="sticky top-0 z-20 flex flex-wrap items-center gap-3 rounded border border-stone-300 bg-stone-100 px-3 py-2 text-sm text-stone-800 shadow-sm"
    data-testid="selection-bar"
  >
    <span role="status" class="font-medium">{m.front_elegant_butterfly_skip({ count })}</span>
    {#if resolving}
      <span class="text-xs text-stone-500">{m.cute_patient_robin_surge()}</span>
    {:else if canSelectAll}
      <button type="button" class="underline" onclick={onselectall}>
        {m.mushy_odd_tuna_pull({ total })}
      </button>
    {/if}
    {#if resolved?.truncated && !resolving}
      <span class="text-xs text-amber-800" data-testid="selection-cap">
        {m.quick_icy_wallaby_quiz({ cap: resolved.cap, count, total: resolved.total })}
      </span>
    {/if}
    {#if failed}
      <span role="alert" class="text-xs text-red-700">{m.dizzy_day_poodle_strive()}</span>
    {/if}
    {#each actions as action (action.id)}
      <action.component placement="bulk" {ids} {search} {onchanged} {list} />
    {/each}
    <button type="button" class="ml-auto underline" onclick={onclear}>
      {m.dizzy_helpful_cougar_hug()}
    </button>
  </section>
{/if}
