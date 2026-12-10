<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import type { RecordActionProps } from '$lib/extensions/types';
  import { runBulk } from '$lib/records/bulkClient';
  import * as m from '$lib/paraglide/messages.js';

  // Single-record Duplicate on the record page (LIT-26): the bulk duplicate with one id,
  // then the copy opens.
  let { record }: RecordActionProps = $props();
  let busy = $state(false);
  let failed = $state(false);

  async function duplicate() {
    busy = true;
    failed = false;
    const res = await runBulk('duplicate', [record.id]);
    busy = false;
    const created = res?.created[0];
    if (created) await goto(resolve(`/data/${created.id}`));
    else failed = true;
  }
</script>

<div class="mt-3 flex items-center gap-2">
  <button
    type="button"
    class="rounded border border-stone-400 px-2 py-1 text-xs disabled:opacity-50"
    disabled={busy}
    onclick={duplicate}>{m.tidy_wild_kestrel_value()}</button
  >
  {#if failed}<span role="alert" class="text-xs text-red-700">{m.fancy_smug_bullock_dazzle()}</span
    >{/if}
</div>
