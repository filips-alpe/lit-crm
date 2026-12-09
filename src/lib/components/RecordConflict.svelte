<script lang="ts">
  import type { SuperForm } from 'sveltekit-superforms';
  import { applyConflictPicks, type ConflictPick, type RecordFields } from '$lib/recordMerge';
  import type { RecordConflictMessage } from '$lib/forms/conflict';
  import * as m from '$lib/paraglide/messages.js';

  let {
    sf,
    conflict,
  }: { sf: SuperForm<Record<string, unknown>>; conflict: RecordConflictMessage } = $props();

  // The conflict screen is keyed on the message, so a new conflict mounts a fresh one.
  // svelte-ignore state_referenced_locally
  const { form, submit } = sf;

  // Every clash starts on the editor's own value: nothing is dropped unless they choose to.
  // svelte-ignore state_referenced_locally
  let picks = $state<Record<string, ConflictPick>>(
    Object.fromEntries(conflict.fields.map((f) => [f.field, 'mine' as const])),
  );

  function show(value: unknown): string {
    if (value === null || value === undefined || value === '') return '—';
    if (value instanceof Date) return value.toISOString();
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  function parseBase(raw: unknown): RecordFields {
    try {
      const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? (parsed as RecordFields) : {};
    } catch {
      return {};
    }
  }

  // Resubmit at the record's current version, with the editor's choices applied.
  function save(event: MouseEvent) {
    const next = applyConflictPicks($form, parseBase($form._base), conflict.fields, picks);
    $form = {
      ...$form,
      ...next.values,
      _base: JSON.stringify(next.base),
      _version: conflict.version,
    };
    submit((event.currentTarget as HTMLButtonElement).form ?? undefined);
  }
</script>

<div role="alert" class="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
  {#if conflict.deleted}
    <p class="font-medium">{m.north_these_capybara_surge()}</p>
  {:else}
    <p class="font-medium">{m.front_zippy_kitten_chop()}</p>
    <p class="mt-1 text-stone-600">{m.patient_mellow_moose_hack()}</p>
    <ul class="mt-3 space-y-3">
      {#each conflict.fields as field (field.field)}
        <li>
          <fieldset>
            <legend class="font-medium">{field.label}</legend>
            <label class="mt-1 flex items-start gap-2">
              <input
                type="radio"
                name={`pick-${field.field}`}
                value="theirs"
                bind:group={picks[field.field]}
              />
              <span
                ><span class="text-stone-500">{m.fair_flat_pigeon_trim()}:</span>
                {show(field.current)}</span
              >
            </label>
            <label class="flex items-start gap-2">
              <input
                type="radio"
                name={`pick-${field.field}`}
                value="mine"
                bind:group={picks[field.field]}
              />
              <span
                ><span class="text-stone-500">{m.cool_left_swallow_clasp()}:</span>
                {show(field.incoming)}</span
              >
            </label>
          </fieldset>
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="mt-3 rounded bg-stone-800 px-3 py-1 text-white hover:bg-stone-700"
      onclick={save}>{m.arable_sharp_cobra_walk()}</button
    >
  {/if}
</div>
