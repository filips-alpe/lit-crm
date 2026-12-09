<script lang="ts">
  import { readableTextColor } from '$lib/utils/contrast';
  import { getRecordOptions } from '$lib/forms/recordOptions';
  import * as m from '$lib/paraglide/messages.js';

  // The universal project field: a chip toggles membership. Reads the project
  // list from the record-options context; the selection is owned by the form.
  // The type's project rule (from the same context) marks the legend; `error` is
  // the form's message for the selection.
  let {
    selected,
    onChange,
    error,
  }: { selected: string[]; onChange: (ids: string[]) => void; error?: string } = $props();

  const { projects, projectRule = 'optional' } = getRecordOptions();

  function toggle(id: string) {
    if (selected.includes(id)) onChange(selected.filter((s) => s !== id));
    else onChange([...selected, id]);
  }
</script>

{#if projects.length || error}
  <fieldset
    class="flex flex-col gap-1"
    aria-describedby={error ? 'project-multiselect-error' : undefined}
  >
    <legend class="text-xs font-medium text-stone-600">
      {m.tiny_few_skunk_sail()}{#if projectRule !== 'optional'}<span aria-hidden="true"
          >&nbsp;*</span
        >{/if}
    </legend>
    <div class="flex flex-wrap gap-1.5">
      {#each projects as p (p.id)}
        {@const on = selected.includes(p.id)}
        <button
          type="button"
          aria-pressed={on}
          onclick={() => toggle(p.id)}
          class={[
            'rounded-full border px-2.5 py-1 text-xs font-medium transition',
            on ? 'border-transparent' : 'border-stone-300 text-stone-600 hover:bg-stone-50',
          ]}
          style={on
            ? `background-color: ${p.color}; color: ${readableTextColor(p.color)}`
            : undefined}
        >
          {p.code}
        </button>
      {/each}
    </div>
    {#if error}
      <p id="project-multiselect-error" role="alert" class="text-xs text-red-700">{error}</p>
    {/if}
  </fieldset>
{/if}
