<script lang="ts">
  import { enhance } from '$app/forms';
  import type { UserOption } from '$lib/forms/recordOptions';
  import type { ProjectFieldErrors, ProjectFormValues } from '$lib/schemas/projects';
  import * as m from '$lib/paraglide/messages.js';

  let {
    values,
    errors = {},
    users,
    canEditCreator,
    creatorName = null,
  }: {
    values: ProjectFormValues;
    errors?: ProjectFieldErrors;
    users: UserOption[];
    /** Admins may name another creator; everyone else sees it read-only. */
    canEditCreator: boolean;
    creatorName?: string | null;
  } = $props();

  const label = (u: UserOption) => (u.name ? `${u.name} (${u.username})` : u.username);
</script>

<form id="ProjectForm" method="POST" action="?/save" use:enhance class="flex flex-col gap-3">
  <label class="flex flex-col gap-1 text-sm">
    <span class="font-medium">{m.few_loved_hare_breathe()}</span>
    <input
      name="code"
      class={['input w-full', errors.code && 'input-error']}
      value={values.code}
      required
      aria-invalid={errors.code ? 'true' : undefined}
      aria-describedby={errors.code ? 'project-code-error' : undefined}
    />
    {#if errors.code}
      <span id="project-code-error" class="text-xs text-red-700">{errors.code}</span>
    {/if}
  </label>

  <label class="flex flex-col gap-1 text-sm">
    <span class="font-medium">{m.flaky_orange_firefox_type()}</span>
    <textarea name="description" class="textarea w-full" rows="3">{values.description}</textarea>
  </label>

  <label class="flex flex-col gap-1 text-sm">
    <span class="font-medium">{m.suave_least_bison_pat()}</span>
    <input
      type="color"
      name="color"
      class="h-9 w-16 cursor-pointer rounded border border-stone-300"
      value={values.color}
      aria-invalid={errors.color ? 'true' : undefined}
    />
    {#if errors.color}
      <span class="text-xs text-red-700">{errors.color}</span>
    {/if}
  </label>

  <label class="flex flex-col gap-1 text-sm">
    <span class="font-medium">{m.agent_crazy_rook_greet()}</span>
    <select name="assigneeId" class="select w-full" value={values.assigneeId}>
      <option value="">{m.frail_tidy_gibbon_trim()}</option>
      {#each users as u (u.id)}
        <option value={u.id}>{label(u)}</option>
      {/each}
    </select>
  </label>

  <div class="flex flex-col gap-1 text-sm">
    {#if canEditCreator}
      <label class="flex flex-col gap-1">
        <span class="font-medium">{m.key_sea_seal_slide()}</span>
        <select name="creatorId" class="select w-full" value={values.creatorId}>
          <option value="">{m.frail_tidy_gibbon_trim()}</option>
          {#each users as u (u.id)}
            <option value={u.id}>{label(u)}</option>
          {/each}
        </select>
      </label>
    {:else if creatorName}
      <span class="font-medium">{m.key_sea_seal_slide()}</span>
      <span data-testid="project-creator">{creatorName}</span>
    {/if}
  </div>

  <div>
    <button type="submit" class="btn btn-primary">{m.actual_major_dolphin_achieve()}</button>
  </div>
</form>
