<script lang="ts">
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import TypeBadge from '$lib/components/TypeBadge.svelte';
  import AvatarImage from '$lib/components/AvatarImage.svelte';
  import RecordConflict from '$lib/components/RecordConflict.svelte';
  import type { RecordConflictMessage } from '$lib/forms/conflict';
  import ProjectMultiselect from '$lib/components/ProjectMultiselect.svelte';
  import ScheduleBadge from '$lib/components/ScheduleBadge.svelte';
  import AllDayToggle from '$lib/components/AllDayToggle.svelte';
  import SaveAsTemplate from '$lib/components/SaveAsTemplate.svelte';
  import { RECORD_TEMPLATE_TYPE_CODE } from '$lib/records/templates';
  import { formatDate } from '$lib/utils/formatDate';
  import { getRecordOptions } from '$lib/forms/recordOptions';
  import { arrayFieldErrors } from '$lib/forms/layout';
  import type { RendererDetailProps } from '$lib/render/props';
  import * as m from '$lib/paraglide/messages.js';

  // Outer frame for an editable detail view. Owns the universal chrome — the
  // <form> wired to the save action, the type/creator/date header, the deleted
  // badge, and the Save footer — so each detail renderer only draws its
  // distinctive body (and any renderer-specific navigation) inside {@render children()}.
  let {
    sf,
    record,
    children,
  }: {
    sf: RendererDetailProps['sf'];
    record: RendererDetailProps['record'];
    children: Snippet;
  } = $props();

  // enhance is a stable action from the parent-created superForm.
  // svelte-ignore state_referenced_locally
  const { form: formData, errors, enhance, message } = sf;
  const failure = $derived(($message as { error?: string } | undefined)?.error);
  const conflict = $derived(
    ($message as { conflict?: RecordConflictMessage } | undefined)?.conflict,
  );
  const date = $derived(formatDate(record.createdAt));
  const readOnly = !!getRecordOptions().access?.readOnly;
  const canDelete = $derived(record.canWrite !== false && getRecordOptions().access !== undefined);
  const deleted = $derived(record.status === 'INACTIVE');
  const canTemplate = $derived(
    !deleted &&
      getRecordOptions().access !== undefined &&
      record.type.code !== RECORD_TEMPLATE_TYPE_CODE,
  );
  const actionUrl = (name: 'save' | 'delete' | 'restore' | 'purge' | 'template') =>
    `${resolve('/(app)/data/[id]', { id: record.id })}?/${name}`;
  // Purge cannot be undone, so it asks first, in the page.
  let confirmingPurge = $state(false);
  const purgeRefused = $derived(
    !!(page.form as { purgeRefused?: boolean } | null | undefined)?.purgeRefused,
  );

  const selectedProjects = $derived(
    Array.isArray($formData.projectIds) ? ($formData.projectIds as string[]) : [],
  );
  const projectError = $derived(
    arrayFieldErrors(($errors as Record<string, unknown>).projectIds)[0],
  );
</script>

{#if deleted}
  <div
    role="status"
    data-testid="record-deleted-banner"
    class="mb-4 flex flex-wrap items-center gap-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
  >
    <span class="flex-1">{m.last_calm_chipmunk_cure()}</span>
    {#if canDelete}
      {#if confirmingPurge}
        <span class="font-medium text-red-800">{m.slow_plane_quail_blend()}</span>
        <form method="POST" action={actionUrl('purge')}>
          <button type="submit" class="rounded bg-red-700 px-3 py-1 text-white hover:bg-red-800"
            >{m.late_ornate_tortoise_persist()}</button
          >
        </form>
        <button
          type="button"
          class="underline hover:text-amber-950"
          onclick={() => (confirmingPurge = false)}>{m.minor_basic_vulture_renew()}</button
        >
      {:else}
        <form method="POST" action={actionUrl('restore')}>
          <button type="submit" class="rounded bg-stone-700 px-3 py-1 text-white hover:bg-stone-800"
            >{m.quaint_ago_wolf_pinch()}</button
          >
        </form>
        <button
          type="button"
          class="text-red-700 underline hover:text-red-900"
          onclick={() => (confirmingPurge = true)}>{m.main_raw_squirrel_clip()}</button
        >
      {/if}
    {/if}
  </div>
{/if}
{#if purgeRefused}
  <p role="alert" class="mb-4 rounded bg-red-50 px-3 py-2 text-sm text-red-700">
    {m.active_male_panther_sail()}
  </p>
{/if}
<form method="POST" action={actionUrl('save')} use:enhance class="flex w-full flex-col gap-4">
  <header class="flex items-center gap-3 border-b border-stone-200 pb-3">
    <TypeBadge
      code={record.type.code}
      color={record.type.color}
      iconSeed={record.type.iconSeed}
      class="size-10 shrink-0 rounded-lg"
    />
    <div class="flex min-w-0 flex-col">
      <span class="truncate text-sm font-semibold text-stone-800">{record.type.code}</span>
      {#if date}<span class="text-xs text-stone-500">{date}</span>{/if}
    </div>
    {#if record.status !== 'ACTIVE'}
      <span class="rounded bg-stone-200 px-1.5 py-0.5 text-xs text-stone-600"
        >{m.long_direct_rook_grace()}</span
      >
    {:else if record.start != null}
      <ScheduleBadge start={record.start} allDay={record.allDay} />
    {/if}
    {#if record.creator}
      <span title={record.creator.name} class="ml-auto shrink-0">
        <AvatarImage user={record.creator} class="size-9" />
      </span>
    {/if}
  </header>

  {#if conflict}
    {#key conflict}
      <RecordConflict {sf} {conflict} />
    {/key}
  {/if}
  {#if failure}
    <p role="alert" class="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{failure}</p>
  {/if}
  {#if readOnly}
    <p role="status" class="rounded bg-stone-100 px-3 py-2 text-sm text-stone-600">
      {m.topical_minor_hawk_hack()}
    </p>
  {/if}

  <fieldset disabled={readOnly} class="m-0 min-w-0 border-0 p-0">
    <ProjectMultiselect
      selected={selectedProjects}
      onChange={(ids) => (($formData.projectIds as unknown) = ids)}
      error={projectError}
    />
  </fieldset>

  {@render children()}

  <AllDayToggle {sf} disabled={readOnly} />

  {#if !readOnly}
    <footer class="flex items-center justify-end gap-3 border-t border-stone-200 pt-3">
      <button
        type="submit"
        class="rounded bg-stone-700 px-4 py-1.5 text-sm text-white hover:bg-stone-800"
        >{m.lime_gross_mole_radiate()}</button
      >
    </footer>
  {/if}
</form>
{#if canDelete && !deleted}
  <!-- Delete only deactivates (the record can be restored), so it needs no confirmation. -->
  <form method="POST" action={actionUrl('delete')} class="mt-2 flex justify-start">
    <button type="submit" class="text-sm text-red-700 underline hover:text-red-900"
      >{m.civil_inclusive_mole_treat()}</button
    >
  </form>
{/if}
{#if canTemplate}
  <SaveAsTemplate action={actionUrl('template')} />
{/if}
