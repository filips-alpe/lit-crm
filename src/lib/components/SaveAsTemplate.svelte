<script lang="ts">
  import { enhance } from '$app/forms';
  import { MAX_TEMPLATE_LABEL } from '$lib/records/templates';
  import * as m from '$lib/paraglide/messages.js';

  // "Save as template" (LIT-29): asks for the label in the page (never a browser dialog), then
  // posts it to the record's `?/template` action. The result is read from the action response
  // here, so it also works in the modal, where `page.form` belongs to the list behind it.
  let { action }: { action: string } = $props();

  let open = $state(false);
  let label = $state('');
  let busy = $state(false);
  let outcome = $state<'saved' | 'label' | 'target' | null>(null);

  const error = $derived(
    outcome === 'label'
      ? m.weak_sunny_jackdaw_shine()
      : outcome === 'target'
        ? m.sea_alive_kitten_fold()
        : null,
  );
</script>

<div class="mt-2 flex flex-col items-start gap-2" data-testid="save-as-template">
  {#if open}
    <form
      method="POST"
      {action}
      class="flex flex-wrap items-end gap-2"
      use:enhance={() => {
        busy = true;
        return async ({ result }) => {
          busy = false;
          if (result.type === 'success') {
            outcome = 'saved';
            open = false;
            label = '';
          } else if (result.type === 'failure') {
            const e = (result.data as { templateError?: 'label' | 'target' } | undefined)
              ?.templateError;
            outcome = e ?? 'target';
          } else {
            outcome = 'target';
          }
        };
      }}
    >
      <label class="flex flex-col gap-1 text-xs font-medium text-stone-600">
        {m.kind_low_shrimp_dazzle()}
        <input
          name="label"
          bind:value={label}
          maxlength={MAX_TEMPLATE_LABEL}
          required
          class="w-64 rounded border border-stone-300 px-2 py-1 text-sm font-normal"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        class="rounded bg-stone-700 px-3 py-1 text-sm text-white hover:bg-stone-800 disabled:opacity-60"
        >{m.lime_gross_mole_radiate()}</button
      >
      <button
        type="button"
        class="text-sm underline hover:text-stone-900"
        onclick={() => {
          open = false;
          outcome = null;
        }}>{m.minor_basic_vulture_renew()}</button
      >
    </form>
  {:else}
    <button
      type="button"
      class="text-sm text-stone-600 underline hover:text-stone-900"
      onclick={() => {
        open = true;
        outcome = null;
      }}>{m.flaky_extra_kestrel_quell()}</button
    >
  {/if}
  {#if outcome === 'saved'}
    <p role="status" class="text-sm text-green-800">{m.lower_even_cuckoo_bless()}</p>
  {:else if error}
    <p role="alert" class="text-sm text-red-700">{error}</p>
  {/if}
</div>
