<script lang="ts">
  import type { SuperForm } from 'sveltekit-superforms';
  import * as m from '$lib/paraglide/messages.js';

  // LIT-28: the all-day toggle of a schedulable record form. The form schema carries `allDay`
  // only for schedulable layouts, so the toggle shows exactly when the key is there.
  let { sf, disabled = false }: { sf: SuperForm<Record<string, unknown>>; disabled?: boolean } =
    $props();

  // svelte-ignore state_referenced_locally
  const { form: formData } = sf;
</script>

{#if 'allDay' in $formData}
  <label class="flex items-center gap-2 text-sm text-stone-700">
    <input
      type="checkbox"
      name="allDay"
      {disabled}
      class="size-4 rounded border-stone-300"
      checked={$formData.allDay === true}
      onchange={(e) => ($formData.allDay = e.currentTarget.checked)}
    />
    {m.that_salty_sawfish_lift()}
  </label>
{/if}
