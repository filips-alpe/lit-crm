<script lang="ts">
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import ProjectFiles from '$lib/components/ProjectFiles.svelte';
  import RecordHistory from '$lib/components/RecordHistory.svelte';
  import ProjectForm from '../ProjectForm.svelte';
  import type { ActionData, PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';

  let { data, form }: { data: PageData; form?: ActionData } = $props();

  const project = $derived(data.project);
  const inactive = $derived(project.status === 'INACTIVE');
  const personName = (p: { name: string; username: string } | null) =>
    p ? p.name || p.username : null;

  // Details | Files (LIT-32). `?tab=files` opens the Files tab directly.
  let tab = $state<'details' | 'files'>(
    page.url.searchParams.get('tab') === 'files' ? 'files' : 'details',
  );

  // Purge asks in the page, never through a browser dialog.
  let confirmingPurge = $state(false);

  // The history panel labels changed columns with the form's own field names.
  const historyLayout = $derived({
    fields: [
      { writeTo: 'code', label: m.few_loved_hare_breathe() },
      { writeTo: 'description', label: m.flaky_orange_firefox_type() },
      { writeTo: 'color', label: m.suave_least_bison_pat() },
      { writeTo: 'assigneeId', label: m.agent_crazy_rook_greet() },
      { writeTo: 'creatorId', label: m.key_sea_seal_slide() },
      { writeTo: 'status', label: m.awake_hour_bison_swim() },
    ],
  });
</script>

<svelte:head><title>{project.code}</title></svelte:head>

<div class="mx-auto w-full max-w-[560px] px-3 py-3 sm:px-4">
  <a href={resolve('/(app)/projects')} class="text-sm text-stone-600 underline"
    >{m.tasty_real_dingo_pride()}</a
  >
  <h2 class="my-3 flex items-center gap-2 text-lg font-semibold">
    <span
      class="inline-block size-4 rounded-full"
      style:background-color={project.color}
      aria-hidden="true"
    ></span>
    <span>{project.code}</span>
    {#if inactive}
      <span class="rounded bg-red-50 px-1.5 py-0.5 text-xs font-normal text-red-600"
        >{m.tiny_this_ant_gaze()}</span
      >
    {/if}
  </h2>

  <div class="tabs-border mb-3 tabs" role="tablist" aria-label={m.plane_legal_goldfish_nurture()}>
    <button
      type="button"
      role="tab"
      id="project-tab-details"
      class="tab"
      class:tab-active={tab === 'details'}
      aria-selected={tab === 'details'}
      aria-controls="project-panel-details"
      onclick={() => (tab = 'details')}>{m.brave_moving_yak_bake()}</button
    >
    <button
      type="button"
      role="tab"
      id="project-tab-files"
      class="tab"
      class:tab-active={tab === 'files'}
      aria-selected={tab === 'files'}
      aria-controls="project-panel-files"
      onclick={() => (tab = 'files')}>{m.knotty_short_spider_express()}</button
    >
  </div>

  {#if tab === 'files'}
    <div id="project-panel-files" role="tabpanel" aria-labelledby="project-tab-files">
      <!-- File changes write project history rows: reload the page data so the panel shows them. -->
      <ProjectFiles projectId={project.id} readOnly={inactive} onchange={() => invalidateAll()} />
    </div>
  {:else}
    <div id="project-panel-details" role="tabpanel" aria-labelledby="project-tab-details">
      {#if form?.error}
        <div role="alert" class="mb-3 alert alert-error">{form.error}</div>
      {:else if form && 'saved' in form && form.saved}
        <div role="status" class="mb-3 alert alert-success">{m.away_slow_llama_zip()}</div>
      {/if}

      {#if project.canWrite}
        {#key project.id}
          <ProjectForm
            values={form && 'values' in form && form.values ? form.values : data.values}
            errors={form && 'errors' in form ? form.errors : undefined}
            users={data.users}
            canEditCreator={data.user.isAdmin}
            creatorName={personName(project.creator)}
          />
        {/key}

        <div class="mt-6 flex flex-wrap items-center gap-2 border-t border-stone-200 pt-4">
          {#if inactive}
            <form method="POST" action="?/restore" use:enhance>
              <button class="btn btn-sm">{m.home_real_orangutan_clasp()}</button>
            </form>
            {#if confirmingPurge}
              <div
                class="flex w-full flex-col gap-2 rounded border border-red-200 bg-red-50 p-3"
                role="group"
                aria-labelledby="project-purge-body"
              >
                <p id="project-purge-body" class="text-sm">
                  {m.pink_vivid_midge_dial({ code: project.code })}
                </p>
                <div class="flex gap-2">
                  <form method="POST" action="?/purge" use:enhance>
                    <button class="btn btn-sm btn-error">{m.dry_zany_cuckoo_hike()}</button>
                  </form>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onclick={() => (confirmingPurge = false)}
                    >{m.minor_basic_vulture_renew()}</button
                  >
                </div>
              </div>
            {:else}
              <button
                type="button"
                class="btn btn-outline btn-sm btn-error"
                onclick={() => (confirmingPurge = true)}>{m.dry_zany_cuckoo_hike()}</button
              >
            {/if}
          {:else}
            <form method="POST" action="?/deactivate" use:enhance>
              <button class="btn btn-sm">{m.weary_quiet_kitten_pat()}</button>
            </form>
            <span class="text-xs text-stone-500">{m.neat_muddy_hamster_peel()}</span>
          {/if}
        </div>
      {:else}
        <p class="mb-3 text-sm text-stone-600" data-testid="project-read-only">
          {m.loose_such_crow_hurl()}
        </p>
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="font-medium">{m.flaky_orange_firefox_type()}</dt>
          <dd>{project.description ?? ''}</dd>
          <dt class="font-medium">{m.key_sea_seal_slide()}</dt>
          <dd>{personName(project.creator) ?? ''}</dd>
          <dt class="font-medium">{m.agent_crazy_rook_greet()}</dt>
          <dd>{personName(project.assignee) ?? ''}</dd>
          <dt class="font-medium">{m.awake_hour_bison_swim()}</dt>
          <dd>{inactive ? m.tiny_this_ant_gaze() : m.orange_mild_rabbit_drum()}</dd>
        </dl>
      {/if}
    </div>
  {/if}

  <!-- Re-mount when a save adds a newer entry: the panel keeps its own pages. -->
  {#key `${project.id}:${data.history.entries[0]?.id ?? ''}`}
    <RecordHistory
      recordId={project.id}
      history={data.history}
      layout={historyLayout}
      historyUrl={`/projects/${encodeURIComponent(project.id)}/history`}
    />
  {/key}
</div>
