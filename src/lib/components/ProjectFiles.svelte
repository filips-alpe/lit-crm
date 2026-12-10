<script lang="ts">
  import { resolve } from '$app/paths';
  import { SvelteSet } from 'svelte/reactivity';
  import { checkUpload, MAX_FILE_BYTES, type UploadRefusal } from '$lib/files/limits';
  import { formatFileSize, type FileView, type ProjectFileView } from '$lib/files/view';
  import { MAX_ZIP_BYTES, MAX_ZIP_FILES } from '$lib/files/zip';
  import * as m from '$lib/paraglide/messages.js';
  import TypeBadge from './TypeBadge.svelte';

  // A project's Files tab (LIT-32): its own files (records of the system `file` type linked to
  // the project) and, read-only, the attachments of its records. Upload, rename, trash, restore
  // and purge go through the file endpoints; the database decides who may do what, and a
  // refusal is shown here. A zip of the selection streams from the zip endpoint.
  let {
    projectId,
    readOnly = false,
    onchange,
  }: {
    projectId: string;
    readOnly?: boolean;
    /** Called after a change the project's history records (add, rename, trash, restore, purge). */
    onchange?: () => void;
  } = $props();

  let files = $state<ProjectFileView[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let messages = $state<string[]>([]);
  let view = $state<'list' | 'grid'>('list');
  const selected = new SvelteSet<string>();
  let renamingId = $state<string | null>(null);
  let renameValue = $state('');
  let purgingId = $state<string | null>(null);

  const active = $derived(files.filter((f) => f.status === 'ACTIVE'));
  const trashed = $derived(files.filter((f) => f.status === 'INACTIVE'));
  const chosen = $derived(active.filter((f) => selected.has(f.id)));
  const chosenBytes = $derived(chosen.reduce((sum, f) => sum + (f.size ?? 0), 0));
  const zipTooLarge = $derived(chosen.length > MAX_ZIP_FILES || chosenBytes > MAX_ZIP_BYTES);
  const allSelected = $derived(active.length > 0 && chosen.length === active.length);
  const zipQuery = $derived(chosen.map((f) => `id=${encodeURIComponent(f.id)}`).join('&'));

  const MB = Math.round(MAX_FILE_BYTES / (1024 * 1024));
  const ZIP_MB = Math.round(MAX_ZIP_BYTES / (1024 * 1024));
  const base = $derived(`/projects/${encodeURIComponent(projectId)}/files`);

  function refusalText(r: UploadRefusal): string {
    switch (r.reason) {
      case 'too_many':
        return m.sunny_fluffy_spider_conquer({ max: r.max });
      case 'empty':
        return m.day_next_moose_peek({ name: r.name });
      case 'too_large':
        return m.brave_least_cow_clip({ name: r.name, max: MB });
      case 'type':
        return m.polite_patchy_dove_pat({ name: r.name });
    }
  }

  function errorText(status: number, error: string | undefined): string {
    if (status === 403) return m.wacky_awake_rabbit_strive();
    if (status === 409 && error === 'conflict') return m.mean_upper_antelope_sing();
    if (status === 413) return m.acidic_even_ape_nurture();
    return m.lower_same_firefox_leap({ error: error ?? String(status) });
  }

  async function readError(res: Response): Promise<{ error?: string; refusals?: UploadRefusal[] }> {
    try {
      return (await res.json()) as { error?: string; refusals?: UploadRefusal[] };
    } catch {
      return {};
    }
  }

  async function load(id: string) {
    const res = await fetch(`/projects/${encodeURIComponent(id)}/files?status=all`);
    if (!res.ok) {
      messages = [m.front_small_bulldog_zap()];
      return;
    }
    files = ((await res.json()) as { files: ProjectFileView[] }).files;
    // A selection only holds files still listed and active.
    for (const sid of selected)
      if (!files.some((f) => f.id === sid && f.status === 'ACTIVE')) selected.delete(sid);
    loaded = true;
  }

  $effect(() => {
    void load(projectId);
  });

  /** Run one file request; on success apply it and tell the page, else show why and reload. */
  async function run(request: () => Promise<Response>, apply: (res: Response) => Promise<void>) {
    messages = [];
    busy = true;
    try {
      const res = await request();
      if (res.ok) {
        await apply(res);
        onchange?.();
      } else {
        const err = await readError(res);
        messages = err.refusals?.length
          ? err.refusals.map(refusalText)
          : [errorText(res.status, err.error)];
        await load(projectId);
      }
    } finally {
      busy = false;
    }
  }

  function replaced(updated: FileView) {
    files = files.map((f) => (f.id === updated.id ? { ...updated, record: f.record } : f));
  }

  async function upload(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    if (picked.length === 0) return;
    const refusals = checkUpload(picked.map((f) => ({ name: f.name, size: f.size, type: f.type })));
    if (refusals.length > 0) {
      messages = refusals.map(refusalText);
      input.value = '';
      return;
    }
    const body = new FormData();
    for (const f of picked) body.append('files', f);
    try {
      await run(
        () => fetch(base, { method: 'POST', body }),
        // Uploaded files come first among the project's own files: reload for the order.
        () => load(projectId),
      );
    } finally {
      input.value = '';
    }
  }

  function trash(file: ProjectFileView) {
    selected.delete(file.id);
    return run(
      () =>
        fetch(`/files/${encodeURIComponent(file.id)}?version=${encodeURIComponent(file.version)}`, {
          method: 'DELETE',
        }),
      async (res) => replaced(((await res.json()) as { file: FileView }).file),
    );
  }

  function restore(file: ProjectFileView) {
    return run(
      () =>
        fetch(
          `/files/${encodeURIComponent(file.id)}/restore?version=${encodeURIComponent(file.version)}`,
          { method: 'POST' },
        ),
      async (res) => replaced(((await res.json()) as { file: FileView }).file),
    );
  }

  function startRename(file: ProjectFileView) {
    renamingId = file.id;
    renameValue = file.name;
    purgingId = null;
  }

  function rename(file: ProjectFileView) {
    const name = renameValue.trim();
    if (!name || name === file.name) {
      renamingId = null;
      return;
    }
    return run(
      () =>
        fetch(`/files/${encodeURIComponent(file.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, version: file.version }),
        }),
      async (res) => {
        replaced(((await res.json()) as { file: FileView }).file);
        renamingId = null;
      },
    );
  }

  function purge(file: ProjectFileView) {
    return run(
      () => fetch(`/files/${encodeURIComponent(file.id)}/purge`, { method: 'POST' }),
      async () => {
        files = files.filter((f) => f.id !== file.id);
        purgingId = null;
      },
    );
  }

  function toggleAll() {
    if (allSelected) selected.clear();
    else for (const f of active) selected.add(f.id);
  }

  function toggle(id: string) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }
</script>

{#snippet thumb(file: ProjectFileView, size: string)}
  {#if file.thumbnail}
    <img
      src={resolve('/(app)/files/[id]/thumb', { id: file.id })}
      alt=""
      class="{size} shrink-0 rounded object-cover"
      loading="lazy"
    />
  {:else}
    <span
      class="{size} flex shrink-0 items-center justify-center rounded bg-stone-100 text-[10px] text-stone-500 uppercase"
      aria-hidden="true">{file.name.split('.').pop()?.slice(0, 4) ?? ''}</span
    >
  {/if}
{/snippet}

{#snippet origin(file: ProjectFileView)}
  {#if file.record}
    <a
      href={resolve('/(app)/data/[id]', { id: file.record.id })}
      class="inline-flex min-w-0 items-center gap-1 text-xs text-stone-600 underline-offset-2 hover:underline"
      data-file-record
    >
      <TypeBadge
        code={file.record.typeCode}
        color={file.record.typeColor}
        iconSeed={null}
        class="size-4 rounded"
        decorative
      />
      <span class="truncate">{file.record.title || m.noble_tired_ocelot_hike()}</span>
      <span class="text-stone-400">{file.record.typeCode}</span>
    </a>
  {:else}
    <span class="text-xs text-stone-500" data-file-project>{m.least_smug_tern_fulfill()}</span>
  {/if}
{/snippet}

{#snippet controls(file: ProjectFileView)}
  {#if !readOnly && !file.record}
    {#if file.status === 'ACTIVE'}
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        disabled={busy}
        data-file-rename
        onclick={() => startRename(file)}>{m.true_strong_kitten_dig()}</button
      >
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        disabled={busy}
        data-file-trash
        onclick={() => trash(file)}>{m.tense_left_firefox_burn()}</button
      >
    {:else}
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        disabled={busy}
        data-file-restore
        onclick={() => restore(file)}>{m.few_maroon_capybara_value()}</button
      >
      <button
        type="button"
        class="btn text-red-600 btn-ghost btn-xs"
        disabled={busy}
        data-file-purge
        onclick={() => {
          purgingId = file.id;
          renamingId = null;
        }}>{m.sweet_aloof_kangaroo_roar()}</button
      >
    {/if}
  {/if}
{/snippet}

{#snippet panels(file: ProjectFileView)}
  {#if renamingId === file.id}
    <form
      class="flex w-full items-center gap-2"
      onsubmit={(e) => {
        e.preventDefault();
        void rename(file);
      }}
    >
      <input
        class="input input-sm min-w-0 flex-1"
        aria-label={m.formal_left_peacock_praise({ name: file.name })}
        maxlength="255"
        bind:value={renameValue}
        data-file-rename-input
      />
      <button class="btn btn-sm" disabled={busy}>{m.fluffy_next_puffin_hack()}</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick={() => (renamingId = null)}
        >{m.minor_basic_vulture_renew()}</button
      >
    </form>
  {/if}
  {#if purgingId === file.id}
    <div
      class="flex w-full flex-col gap-2 rounded border border-red-200 bg-red-50 p-2"
      role="group"
      aria-labelledby="purge-{file.id}"
    >
      <p id="purge-{file.id}" class="text-sm">{m.mean_house_sheep_fetch({ name: file.name })}</p>
      <div class="flex gap-2">
        <button
          type="button"
          class="btn btn-sm btn-error"
          disabled={busy}
          data-file-purge-confirm
          onclick={() => purge(file)}>{m.sweet_aloof_kangaroo_roar()}</button
        >
        <button type="button" class="btn btn-ghost btn-sm" onclick={() => (purgingId = null)}
          >{m.minor_basic_vulture_renew()}</button
        >
      </div>
    </div>
  {/if}
{/snippet}

{#snippet select(file: ProjectFileView)}
  <input
    type="checkbox"
    class="checkbox checkbox-sm"
    aria-label={m.jumpy_ornate_robin_win({ name: file.name })}
    checked={selected.has(file.id)}
    onchange={() => toggle(file.id)}
    data-file-select
  />
{/snippet}

{#snippet download(file: ProjectFileView)}
  <a
    href={resolve('/(app)/files/[id]', { id: file.id })}
    download={file.name}
    class="truncate text-sm text-stone-800 underline-offset-2 hover:underline"
    data-file-download>{file.name}</a
  >
{/snippet}

{#snippet listRow(file: ProjectFileView)}
  <li
    class="flex flex-wrap items-center gap-3 py-1.5"
    data-file={file.id}
    data-file-status={file.status}
  >
    {#if file.status === 'ACTIVE'}{@render select(file)}{/if}
    {@render thumb(file, 'h-10 w-10')}
    <div class="flex min-w-0 flex-1 flex-col">
      {@render download(file)}
      <span class="flex flex-wrap items-center gap-2 text-xs text-stone-500">
        {formatFileSize(file.size)}
        {@render origin(file)}
      </span>
    </div>
    {@render controls(file)}
    {@render panels(file)}
  </li>
{/snippet}

<div class="flex flex-col gap-3" data-project-files>
  <div class="flex flex-wrap items-center gap-2">
    {#if !readOnly}
      <label class="btn btn-sm" class:btn-disabled={busy}>
        {busy ? m.key_fluffy_ostrich_dash() : m.icy_careful_blackbird_gulp()}
        <input
          type="file"
          multiple
          class="sr-only"
          disabled={busy}
          data-file-input
          onchange={(e) => upload(e.currentTarget)}
        />
      </label>
    {/if}
    <div class="join ml-auto" role="group" aria-label={m.wide_trite_robin_assure()}>
      <button
        type="button"
        class="btn join-item btn-sm"
        class:btn-active={view === 'list'}
        aria-pressed={view === 'list'}
        onclick={() => (view = 'list')}>{m.helpful_stock_finch_talk()}</button
      >
      <button
        type="button"
        class="btn join-item btn-sm"
        class:btn-active={view === 'grid'}
        aria-pressed={view === 'grid'}
        data-files-grid
        onclick={() => (view = 'grid')}>{m.east_chunky_tern_greet()}</button
      >
    </div>
  </div>

  {#if messages.length > 0}
    <ul class="text-sm text-red-600" role="alert">
      {#each messages as msg, i (i)}
        <li>{msg}</li>
      {/each}
    </ul>
  {/if}

  {#if loaded && active.length === 0}
    <p class="text-sm text-stone-500">{m.glad_tough_ibex_bend()}</p>
  {/if}

  {#if active.length > 0}
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <label class="flex items-center gap-2">
        <input
          type="checkbox"
          class="checkbox checkbox-sm"
          checked={allSelected}
          onchange={toggleAll}
          data-files-select-all
        />
        {m.petty_smart_barbel_blink()}
      </label>
      {#if chosen.length > 0 && !zipTooLarge}
        <a
          href="{resolve('/(app)/projects/[id]/files/zip', { id: projectId })}?{zipQuery}"
          download
          class="btn btn-sm"
          data-files-zip>{m.patient_legal_newt_lock({ count: chosen.length })}</a
        >
      {:else}
        <button type="button" class="btn btn-sm" disabled data-files-zip
          >{m.patient_legal_newt_lock({ count: chosen.length })}</button
        >
      {/if}
      <span class="text-xs" class:text-red-600={zipTooLarge} class:text-stone-500={!zipTooLarge}>
        {zipTooLarge ? m.acidic_even_ape_nurture() : ''}
        {m.large_smart_crow_grasp({ files: MAX_ZIP_FILES, mb: ZIP_MB })}
      </span>
    </div>

    {#if view === 'list'}
      <ul class="divide-y divide-stone-100" data-files-view="list">
        {#each active as file (file.id)}
          {@render listRow(file)}
        {/each}
      </ul>
    {:else}
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3" data-files-view="grid">
        {#each active as file (file.id)}
          <li
            class="flex flex-col gap-1 rounded border border-stone-200 p-2"
            data-file={file.id}
            data-file-status={file.status}
          >
            <div class="relative">
              {@render thumb(file, 'aspect-square w-full')}
              <span class="absolute top-1 left-1">{@render select(file)}</span>
            </div>
            {@render download(file)}
            <span class="text-xs text-stone-500">{formatFileSize(file.size)}</span>
            {@render origin(file)}
            <div class="flex flex-wrap">{@render controls(file)}</div>
            {@render panels(file)}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if active.some((f) => f.record)}
    <p class="text-xs text-stone-500">{m.chunky_crisp_fly_gleam()}</p>
  {/if}

  {#if trashed.length > 0}
    <details class="text-sm" data-files-trash>
      <summary class="cursor-pointer text-stone-500">
        {m.best_next_bobcat_catch({ count: trashed.length })}
      </summary>
      <ul class="divide-y divide-stone-100">
        {#each trashed as file (file.id)}
          {@render listRow(file)}
        {/each}
      </ul>
    </details>
  {/if}
</div>
