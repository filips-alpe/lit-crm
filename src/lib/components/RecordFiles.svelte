<script lang="ts">
  import { resolve } from '$app/paths';
  import { checkUpload, MAX_FILE_BYTES, type UploadRefusal } from '$lib/files/limits';
  import { formatFileSize, type FileView } from '$lib/files/view';
  import * as m from '$lib/paraglide/messages.js';
  import ImageAnnotator from './ImageAnnotator.svelte';

  // The attachments area of a record (LIT-31): its files are child records of the system `file`
  // type, listed, uploaded, trashed and restored through the file endpoints. The database decides
  // who may do what; this panel only hides the controls a read-only viewer cannot use.
  let {
    recordId,
    readOnly = false,
    inputId,
  }: {
    /** The record whose files these are; absent while the record is not saved yet. */
    recordId?: string;
    readOnly?: boolean;
    /** Id for the file input, so the field label points at it. */
    inputId?: string;
  } = $props();

  let files = $state<FileView[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let messages = $state<string[]>([]);

  const active = $derived(files.filter((f) => f.status === 'ACTIVE'));
  // LIT-33: the image open in the lightbox, and which image is the record's primary one
  // (pinned, else the oldest active image, the same rule as the server's).
  let openId = $state<string | null>(null);
  const opened = $derived(files.find((f) => f.id === openId) ?? null);
  const images = $derived(active.filter((f) => f.thumbnail && f.width && f.height));
  const primaryId = $derived((images.find((f) => f.primary) ?? images[0])?.id ?? null);

  function replace(updated: FileView) {
    files = files.map((f) => (f.id === updated.id ? updated : f));
  }

  async function pin(file: FileView) {
    if (!recordId) return;
    messages = [];
    busy = true;
    try {
      const res = await fetch(
        `/files/${encodeURIComponent(file.id)}/primary?version=${encodeURIComponent(file.version)}`,
        { method: 'POST' },
      );
      if (!res.ok) messages = [errorText(res.status, (await readError(res)).error)];
      // Pinning unpins the others: reload to show every file's new state and version.
      await load(recordId);
    } finally {
      busy = false;
    }
  }
  const trashed = $derived(files.filter((f) => f.status === 'INACTIVE'));

  const MB = Math.round(MAX_FILE_BYTES / (1024 * 1024));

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
    if (status === 403) return m.every_curly_crab_prosper();
    if (status === 409) return m.mean_upper_antelope_sing();
    return m.mean_few_gadfly_drip({ error: error ?? String(status) });
  }

  async function readError(res: Response): Promise<{ error?: string; refusals?: UploadRefusal[] }> {
    try {
      return (await res.json()) as { error?: string; refusals?: UploadRefusal[] };
    } catch {
      return {};
    }
  }

  async function load(id: string) {
    const res = await fetch(`/data/${encodeURIComponent(id)}/files?status=all`);
    if (!res.ok) {
      messages = [m.front_small_bulldog_zap()];
      return;
    }
    files = ((await res.json()) as { files: FileView[] }).files;
    loaded = true;
  }

  $effect(() => {
    if (recordId) void load(recordId);
  });

  async function upload(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    if (!recordId || picked.length === 0) return;
    messages = [];
    const refusals = checkUpload(picked.map((f) => ({ name: f.name, size: f.size, type: f.type })));
    if (refusals.length > 0) {
      messages = refusals.map(refusalText);
      input.value = '';
      return;
    }
    busy = true;
    try {
      const body = new FormData();
      for (const f of picked) body.append('files', f);
      const res = await fetch(`/data/${encodeURIComponent(recordId)}/files`, {
        method: 'POST',
        body,
      });
      if (res.ok) {
        const created = ((await res.json()) as { files: FileView[] }).files;
        files = [...files, ...created];
      } else {
        const err = await readError(res);
        messages = err.refusals?.length
          ? err.refusals.map(refusalText)
          : [errorText(res.status, err.error)];
        // Files stored before a failure stay: show what is really there.
        await load(recordId);
      }
    } finally {
      busy = false;
      input.value = '';
    }
  }

  async function change(file: FileView, action: 'trash' | 'restore') {
    if (!recordId) return;
    messages = [];
    busy = true;
    try {
      const version = encodeURIComponent(file.version);
      const id = encodeURIComponent(file.id);
      const res =
        action === 'trash'
          ? await fetch(`/files/${id}?version=${version}`, { method: 'DELETE' })
          : await fetch(`/files/${id}/restore?version=${version}`, { method: 'POST' });
      if (res.ok) {
        const updated = ((await res.json()) as { file: FileView }).file;
        files = files.map((f) => (f.id === updated.id ? updated : f));
      } else {
        messages = [errorText(res.status, (await readError(res)).error)];
        await load(recordId);
      }
    } finally {
      busy = false;
    }
  }
</script>

{#snippet fileRow(file: FileView)}
  <li class="flex items-center gap-3 py-1.5" data-file={file.id} data-file-status={file.status}>
    {#if file.thumbnail && file.width && file.height && file.status === 'ACTIVE'}
      <button
        type="button"
        class="shrink-0 rounded focus-visible:ring-2 focus-visible:ring-stone-400"
        aria-label={m.warm_just_shrike_value({ name: file.name })}
        data-file-open
        onclick={() => (openId = file.id)}
      >
        <img
          src={resolve('/(app)/files/[id]/thumb', { id: file.id })}
          alt=""
          class="h-10 w-10 rounded object-cover"
          loading="lazy"
        />
      </button>
    {:else if file.thumbnail}
      <img
        src={resolve('/(app)/files/[id]/thumb', { id: file.id })}
        alt=""
        class="h-10 w-10 shrink-0 rounded object-cover"
        loading="lazy"
      />
    {:else}
      <span
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-stone-100 text-[10px] text-stone-500 uppercase"
        aria-hidden="true">{file.name.split('.').pop()?.slice(0, 4) ?? ''}</span
      >
    {/if}
    <div class="flex min-w-0 flex-1 flex-col">
      <a
        href={resolve('/(app)/files/[id]', { id: file.id })}
        download={file.name}
        class="truncate text-sm text-stone-800 underline-offset-2 hover:underline"
        data-file-download>{file.name}</a
      >
      <span class="text-xs text-stone-500">
        {formatFileSize(file.size)}
        {#if file.id === primaryId}
          <span class="ml-1 rounded bg-amber-100 px-1 text-amber-800" data-file-primary
            >{m.formal_main_blackbird_nourish()}</span
          >
        {/if}
      </span>
    </div>
    {#if !readOnly}
      {#if file.status === 'ACTIVE' && file.thumbnail && file.width && file.height && !file.primary}
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          disabled={busy}
          data-file-pin
          onclick={() => pin(file)}>{m.icy_sour_dachshund_pause()}</button
        >
      {/if}
      {#if file.status === 'ACTIVE'}
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          disabled={busy}
          onclick={() => change(file, 'trash')}>{m.tense_left_firefox_burn()}</button
        >
      {:else}
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          disabled={busy}
          onclick={() => change(file, 'restore')}>{m.few_maroon_capybara_value()}</button
        >
      {/if}
    {/if}
  </li>
{/snippet}

<div class="flex flex-col gap-2" data-record-files>
  {#if !recordId}
    <p class="text-sm text-stone-500">{m.heroic_clear_skate_roam()}</p>
  {:else}
    {#if loaded && active.length === 0}
      <p class="text-sm text-stone-500">{m.many_still_llama_approve()}</p>
    {/if}
    {#if active.length > 0}
      <ul class="divide-y divide-stone-100">
        {#each active as file (file.id)}
          {@render fileRow(file)}
        {/each}
      </ul>
    {/if}
    {#if !readOnly}
      <label class="btn w-fit btn-sm" class:btn-disabled={busy}>
        {busy ? m.key_fluffy_ostrich_dash() : m.icy_careful_blackbird_gulp()}
        <input
          id={inputId}
          type="file"
          multiple
          class="sr-only"
          disabled={busy}
          data-file-input
          onchange={(e) => upload(e.currentTarget)}
        />
      </label>
    {/if}
    {#if messages.length > 0}
      <ul class="text-sm text-red-600" role="alert">
        {#each messages as msg, i (i)}
          <li>{msg}</li>
        {/each}
      </ul>
    {/if}
    {#if trashed.length > 0}
      <details class="text-sm">
        <summary class="cursor-pointer text-stone-500">
          {m.best_next_bobcat_catch({ count: trashed.length })}
        </summary>
        <ul class="divide-y divide-stone-100 opacity-70">
          {#each trashed as file (file.id)}
            {@render fileRow(file)}
          {/each}
        </ul>
      </details>
    {/if}
  {/if}
</div>

{#if opened}
  <ImageAnnotator file={opened} {readOnly} onchange={replace} onclose={() => (openId = null)} />
{/if}
