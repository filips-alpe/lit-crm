<script lang="ts">
  // Test harness: a superForm around RecordConflict that reports what it would post.
  import { get } from 'svelte/store';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod4 } from 'sveltekit-superforms/adapters';
  import { z } from 'zod';
  import RecordConflict from './RecordConflict.svelte';
  import type { RecordConflictMessage } from '$lib/forms/conflict';

  let {
    conflict,
    values,
    onSubmit,
  }: {
    conflict: RecordConflictMessage;
    values: Record<string, unknown>;
    onSubmit: (values: Record<string, unknown>) => void;
  } = $props();

  const schema = z.object({
    title: z.string().optional(),
    note: z.string().optional(),
    _version: z.string().optional(),
    _base: z.string().optional(),
  });
  // svelte-ignore state_referenced_locally
  const sf = superForm(defaults(values, zod4(schema)), {
    dataType: 'json',
    onSubmit: ({ cancel }) => {
      onSubmit(get(sf.form));
      cancel();
    },
  });
</script>

<form method="POST" use:sf.enhance>
  <RecordConflict {sf} {conflict} />
</form>
