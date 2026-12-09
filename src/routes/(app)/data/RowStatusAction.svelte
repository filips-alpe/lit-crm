<script lang="ts" module>
  /** What a finished row action reports back to the list (LIT-23). */
  export type RowStatusResult =
    | { id: string; status: 'ACTIVE' | 'INACTIVE'; version: string }
    | { id: string; error: 'conflict' | 'forbidden' | 'invalid' };
</script>

<script lang="ts">
  import { enhance } from '$app/forms';
  import * as m from '$lib/paraglide/messages.js';

  // Deactivate (ACTIVE row) or Restore (INACTIVE row) straight from a /data list row, for users
  // who can write it. Posts to the list's own action with the version the list showed, so a row
  // changed meanwhile is refused; the page keeps its URL because the action does not redirect.
  let {
    row,
    name,
    ondone,
  }: {
    row: { id: string; status: string; updatedAt: Date | string; canWrite: boolean };
    /** What the record is, for the button's accessible name. */
    name: string;
    /** Runs after the list data is refreshed, with the action's outcome. */
    ondone: (result: RowStatusResult) => void;
  } = $props();

  const deactivating = $derived(row.status === 'ACTIVE');
  const version = $derived(new Date(row.updatedAt).toISOString());
  let busy = $state(false);
</script>

{#if row.canWrite}
  <form
    method="POST"
    action={deactivating ? '?/deactivate' : '?/restore'}
    class="inline"
    use:enhance={() => {
      busy = true;
      return async ({ result, update }) => {
        // Refresh the list data (totals, rows) without resetting other forms on the page.
        await update({ reset: false });
        busy = false;
        if (result.type === 'success' || result.type === 'failure') {
          const outcome = result.data?.rowStatus as RowStatusResult | undefined;
          if (outcome) ondone(outcome);
        }
      };
    }}
  >
    <input type="hidden" name="id" value={row.id} />
    <input type="hidden" name="version" value={version} />
    <button
      type="submit"
      disabled={busy}
      aria-label={deactivating
        ? m.antsy_green_jannes_drip({ name })
        : m.many_alert_osprey_cure({ name })}
      class={[
        'rounded px-1.5 py-0.5 text-xs underline disabled:opacity-50',
        deactivating ? 'text-red-700 hover:text-red-900' : 'text-stone-700 hover:text-stone-900',
      ]}
      data-testid={deactivating ? 'row-deactivate' : 'row-restore'}
    >
      {deactivating ? m.gray_candid_squid_kiss() : m.quaint_ago_wolf_pinch()}
    </button>
  </form>
{/if}
