<script lang="ts">
  import type { BulkActionProps } from '$lib/extensions/types';
  import { runBulk, type BulkOp, type BulkOutcome } from '$lib/records/bulkClient';
  import * as m from '$lib/paraglide/messages.js';
  import BulkResult from './BulkResult.svelte';

  // The built-in `bulk` actions (LIT-26): change a field, add/remove a project, deactivate or
  // restore, duplicate. Each posts to its /data form action and shows the `{ ok, failed }` answer.
  let { ids, onchanged, list }: BulkActionProps = $props();

  const fields = $derived(list?.fields ?? []);
  const projects = $derived(list?.projects ?? []);
  const includeDeleted = $derived(list?.includeDeleted ?? false);

  let fieldId = $state('');
  let mode = $state<'set' | 'prepend' | 'append' | 'replace'>('set');
  let value = $state('');
  let find = $state('');
  let projectId = $state('');
  let busy = $state(false);
  let outcome = $state<BulkOutcome | 'error' | null>(null);

  async function run(op: BulkOp, extra: Record<string, string> = {}) {
    busy = true;
    outcome = null;
    const res = await runBulk(op, ids, extra);
    busy = false;
    outcome = res ?? 'error';
    if (res && res.ok.length > 0) onchanged?.();
  }

  const applyField = (e: SubmitEvent) => {
    e.preventDefault();
    void run('field', { fieldId: fieldId || fields[0]?.id || '', mode, value, find });
  };
  const applyProject = (action: 'add' | 'remove') => {
    if (projectId) void run('project', { projectId, action });
  };
  const input = 'rounded border border-stone-300 bg-white px-2 py-1 text-xs';
  const btn = 'rounded border border-stone-400 px-2 py-1 text-xs disabled:opacity-50';
</script>

<div class="flex w-full flex-wrap items-end gap-3" data-testid="bulk-actions">
  {#if fields.length > 0}
    <form class="flex flex-wrap items-end gap-1" onsubmit={applyField}>
      <label class="text-xs"
        >{m.grassy_wide_lamb_stab()}
        <select class={input} bind:value={fieldId} name="fieldId">
          {#each fields as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
        </select>
      </label>
      <label class="text-xs"
        >{m.large_small_shell_tickle()}
        <select class={input} bind:value={mode} name="mode">
          <option value="set">{m.that_maroon_starfish_tear()}</option>
          <option value="prepend">{m.sleek_true_nuthatch_scold()}</option>
          <option value="append">{m.bald_mealy_manatee_expand()}</option>
          <option value="replace">{m.super_many_wren_propel()}</option>
        </select>
      </label>
      {#if mode === 'replace'}
        <label class="text-xs"
          >{m.neat_cute_anaconda_spark()}
          <input class={input} bind:value={find} name="find" required />
        </label>
      {/if}
      <label class="text-xs"
        >{m.civil_smug_kudu_rush()}
        <input class={input} bind:value name="value" />
      </label>
      <button type="submit" class={btn} disabled={busy}>{m.zany_awake_newt_treasure()}</button>
    </form>
  {:else}
    <span class="text-xs text-stone-500">{m.steep_ornate_lamb_compose()}</span>
  {/if}

  {#if projects.length > 0}
    <div class="flex items-end gap-1">
      <label class="text-xs"
        >{m.spare_short_hyena_tickle()}
        <select class={input} bind:value={projectId} name="projectId">
          <option value="">{m.blue_full_weasel_stab()}</option>
          {#each projects as p (p.id)}<option value={p.id}>{p.code}</option>{/each}
        </select>
      </label>
      <button
        type="button"
        class={btn}
        disabled={busy || !projectId}
        onclick={() => applyProject('add')}>{m.last_key_cod_honor()}</button
      >
      <button
        type="button"
        class={btn}
        disabled={busy || !projectId}
        onclick={() => applyProject('remove')}>{m.tense_due_oryx_tend()}</button
      >
    </div>
  {/if}

  {#if includeDeleted}
    <button type="button" class={btn} disabled={busy} onclick={() => run('restore')}
      >{m.frail_happy_lion_favor()}</button
    >
  {:else}
    <button type="button" class={btn} disabled={busy} onclick={() => run('deactivate')}
      >{m.blue_smug_porpoise_lift()}</button
    >
  {/if}
  <button type="button" class={btn} disabled={busy} onclick={() => run('duplicate')}
    >{m.tidy_wild_kestrel_value()}</button
  >

  {#if outcome}
    <BulkResult {outcome} ondismiss={() => (outcome = null)} />
  {/if}
</div>
