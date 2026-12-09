<script lang="ts">
  import * as m from '$lib/paraglide/messages.js';

  export interface TemplateChoice {
    id: string;
    label: string;
    values: Record<string, unknown>;
    projectIds: string[];
  }

  // "From template" (LIT-29): lists the templates of the chosen type; picking one reports its
  // prefill to the form, picking "No template" reports null (the form goes back to its defaults).
  let {
    templates,
    onPick,
  }: { templates: TemplateChoice[]; onPick: (template: TemplateChoice | null) => void } = $props();

  let selected = $state('');

  function change() {
    onPick(templates.find((t) => t.id === selected) ?? null);
  }
</script>

{#if templates.length > 0}
  <label class="flex flex-col gap-1 text-xs font-medium text-stone-600">
    {m.fit_giant_squirrel_radiate()}
    <select
      data-testid="template-picker"
      bind:value={selected}
      onchange={change}
      class="rounded border border-stone-300 bg-white px-2 py-1.5 text-sm font-normal"
    >
      <option value="">{m.factual_nice_herring_drip()}</option>
      {#each templates as t (t.id)}
        <option value={t.id}>{t.label}</option>
      {/each}
    </select>
  </label>
{/if}
