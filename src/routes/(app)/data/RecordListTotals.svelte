<script lang="ts">
  import * as m from '$lib/paraglide/messages.js';
  import { FIELD_TYPES } from '$lib/fields/registry';
  import type { PageData } from './$types';

  // Count and amount totals of the whole filtered list (LIT-22); masked rows are left out.
  let { totals }: { totals: PageData['totals'] } = $props();

  const fmt = (column: 'sum' | 'hours' | 'total', value: number) =>
    FIELD_TYPES.number.format(column, value) ?? String(value);
</script>

<span class="flex flex-wrap items-center gap-2" data-testid="record-list-totals">
  <span>{m.any_fun_sloth_list({ total: totals.count })}</span>
  <span>
    {m.arable_simple_okapi_emerge({
      sum: fmt('sum', totals.sum),
      hours: fmt('hours', totals.hours),
      total: fmt('total', totals.total),
    })}
  </span>
  {#if totals.partial}
    <span
      class="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800"
      title={m.petty_clear_canary_kiss()}
    >
      {m.swift_acidic_marmot_lock({ masked: totals.masked })}
    </span>
  {/if}
</span>
