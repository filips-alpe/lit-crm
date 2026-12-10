<script lang="ts">
  import type { BulkOutcome, BulkReason } from '$lib/records/bulkClient';
  import * as m from '$lib/paraglide/messages.js';

  // The `{ ok, failed }` answer of a bulk action, shown in the page (LIT-26).
  let { outcome, ondismiss }: { outcome: BulkOutcome | 'error'; ondismiss: () => void } = $props();

  const reason = (r: BulkReason) =>
    r === 'forbidden'
      ? m.smart_ornate_bat_fold()
      : r === 'validation'
        ? m.active_great_marmot_propel()
        : r === 'conflict'
          ? m.clean_same_javelina_trip()
          : m.aware_cool_fox_charm();
</script>

<div class="flex w-full flex-col gap-1 text-xs" data-testid="bulk-result">
  {#if outcome === 'error'}
    <p role="alert" class="text-red-700">{m.fancy_smug_bullock_dazzle()}</p>
  {:else}
    <p role="status" class={outcome.failed.length ? 'text-amber-800' : 'text-emerald-800'}>
      {m.witty_salty_whale_sway({ ok: outcome.ok.length, failed: outcome.failed.length })}
    </p>
    {#if outcome.failed.length}
      <ul class="list-disc pl-5 text-amber-900" data-testid="bulk-failed">
        {#each outcome.failed as f (f.id)}
          <li><code>{f.id}</code>: {reason(f.reason)}</li>
        {/each}
      </ul>
    {/if}
  {/if}
  <button type="button" class="self-start underline" onclick={ondismiss}>
    {m.kind_candid_penguin_dare()}
  </button>
</div>
