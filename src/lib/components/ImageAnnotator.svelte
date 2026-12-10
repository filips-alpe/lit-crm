<script lang="ts">
  import { resolve } from '$app/paths';
  import { annotationRectSchema, type Annotation, type AnnotationRect } from '$lib/files/meta';
  import type { FileView } from '$lib/files/view';
  import * as m from '$lib/paraglide/messages.js';

  // The lightbox of an image attachment (LIT-33): the full image with its annotations drawn over
  // it as rectangles (fractions of the image size) and listed as text beside it. A writer draws a
  // rectangle by dragging on the image, moves one by dragging it, or types its position and label
  // in the form (no pointer needed). Every change goes to `/files/[id]/annotations` with the
  // file's version, so a stale edit is refused rather than overwriting someone else's labels.
  let {
    file,
    readOnly = false,
    onchange,
    onclose,
  }: {
    file: FileView;
    readOnly?: boolean;
    /** The file as the server returned it after a change. */
    onchange?: (file: FileView) => void;
    onclose: () => void;
  } = $props();

  // A local copy, replaced by each server answer (the parent gets it through onchange).
  let current = $state<FileView | null>(null);
  // With onchange the parent owns the file (it may also reload it); without, keep our own copy.
  const view = $derived(onchange ? file : (current ?? file));
  const annotations = $derived(view.annotations);

  type Draft = {
    id: string | null;
    x: number;
    y: number;
    width: number;
    height: number;
    message: string;
  };
  let draft = $state<Draft | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let stage = $state<HTMLDivElement | null>(null);
  let dialog = $state<HTMLDivElement | null>(null);

  // Pointer gesture on the image: drawing a new rectangle, or moving an existing one.
  type Gesture =
    | { kind: 'draw'; x0: number; y0: number }
    | { kind: 'move'; id: string; dx: number; dy: number; width: number; height: number };
  let gesture: Gesture | null = null;
  let moved = $state<{ id: string; x: number; y: number } | null>(null);

  // Focus the close button when the lightbox opens and the label when a form opens.
  const focusOnMount = (el: HTMLElement) => {
    el.focus();
  };

  const pct = (v: number) => Math.round(v * 1000) / 10;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  function point(e: PointerEvent): { x: number; y: number } | null {
    if (!stage) return null;
    const box = stage.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return null;
    return {
      x: clamp((e.clientX - box.left) / box.width),
      y: clamp((e.clientY - box.top) / box.height),
    };
  }

  function rectOf(a: Annotation): AnnotationRect {
    if (moved?.id === a.id) return { x: moved.x, y: moved.y, width: a.width, height: a.height };
    return a;
  }

  function startDraw(e: PointerEvent) {
    if (readOnly || busy || e.button !== 0) return;
    const p = point(e);
    if (!p) return;
    e.preventDefault();
    stage?.setPointerCapture?.(e.pointerId);
    gesture = { kind: 'draw', x0: p.x, y0: p.y };
    draft = { id: null, x: p.x, y: p.y, width: 0, height: 0, message: draft?.message ?? '' };
  }

  function startMove(e: PointerEvent, a: Annotation) {
    if (readOnly || busy || e.button !== 0) return;
    const p = point(e);
    if (!p) return;
    e.preventDefault();
    e.stopPropagation();
    stage?.setPointerCapture?.(e.pointerId);
    gesture = {
      kind: 'move',
      id: a.id,
      dx: p.x - a.x,
      dy: p.y - a.y,
      width: a.width,
      height: a.height,
    };
  }

  function track(e: PointerEvent) {
    if (!gesture) return;
    const p = point(e);
    if (!p) return;
    if (gesture.kind === 'draw' && draft) {
      draft.x = Math.min(gesture.x0, p.x);
      draft.y = Math.min(gesture.y0, p.y);
      draft.width = Math.abs(p.x - gesture.x0);
      draft.height = Math.abs(p.y - gesture.y0);
    } else if (gesture.kind === 'move') {
      moved = {
        id: gesture.id,
        x: Math.min(1 - gesture.width, Math.max(0, p.x - gesture.dx)),
        y: Math.min(1 - gesture.height, Math.max(0, p.y - gesture.dy)),
      };
    }
  }

  async function finish() {
    const g = gesture;
    gesture = null;
    if (g?.kind === 'draw' && draft && (draft.width < 0.01 || draft.height < 0.01)) {
      draft = null; // a click, not a drag
    } else if (g?.kind === 'move' && moved) {
      const target = moved;
      const a = annotations.find((x) => x.id === target.id);
      if (a && (Math.abs(a.x - target.x) > 1e-4 || Math.abs(a.y - target.y) > 1e-4)) {
        await send('PATCH', { id: target.id, x: target.x, y: target.y });
      }
      moved = null;
    }
  }

  function startAdd() {
    error = null;
    draft = { id: null, x: 0.25, y: 0.25, width: 0.5, height: 0.5, message: '' };
  }

  function startEdit(a: Annotation) {
    error = null;
    draft = { id: a.id, x: a.x, y: a.y, width: a.width, height: a.height, message: a.message };
  }

  async function send(
    method: 'POST' | 'PATCH' | 'DELETE',
    body: Record<string, unknown>,
  ): Promise<boolean> {
    busy = true;
    error = null;
    try {
      const res = await fetch(resolve('/(app)/files/[id]/annotations', { id: view.id }), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, version: view.version }),
      });
      if (!res.ok) {
        error =
          res.status === 409
            ? m.mean_upper_antelope_sing()
            : res.status === 403
              ? m.every_curly_crab_prosper()
              : res.status === 400
                ? m.cool_cool_okapi_climb()
                : m.mean_few_gadfly_drip({ error: String(res.status) });
        return false;
      }
      const updated = ((await res.json()) as { file: FileView }).file;
      current = updated;
      onchange?.(updated);
      return true;
    } catch {
      error = m.mean_few_gadfly_drip({ error: 'network' });
      return false;
    } finally {
      busy = false;
    }
  }

  async function save() {
    if (!draft) return;
    const rect = { x: draft.x, y: draft.y, width: draft.width, height: draft.height };
    if (!annotationRectSchema.safeParse(rect).success || draft.message.trim() === '') {
      error = m.cool_cool_okapi_climb();
      return;
    }
    const ok = draft.id
      ? await send('PATCH', { id: draft.id, ...rect, message: draft.message })
      : await send('POST', { ...rect, message: draft.message });
    if (ok) draft = null;
  }

  async function remove(a: Annotation) {
    if (draft?.id === a.id) draft = null;
    await send('DELETE', { id: a.id });
    // The focused button is gone: keep focus inside the dialog so Escape still closes it.
    dialog?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (draft) draft = null;
      else onclose();
    }
  }

  // Percent inputs edit the draft's fractions.
  type Side = 'x' | 'y' | 'width' | 'height';
  const getPct = (key: Side) => (draft ? pct(draft[key]) : 0);
  function setPct(key: Side, v: number) {
    if (draft) draft[key] = Number.isFinite(v) ? v / 100 : 0;
  }

  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
</script>

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
  role="dialog"
  aria-modal="true"
  aria-label={view.name}
  tabindex="-1"
  data-image-annotator
  bind:this={dialog}
  {onkeydown}
>
  <div
    class="flex max-h-full w-full max-w-6xl flex-col gap-3 overflow-auto rounded bg-white p-4 lg:flex-row"
  >
    <div class="min-w-0 flex-1">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        bind:this={stage}
        class={['relative mx-auto w-fit touch-none select-none', !readOnly && 'cursor-crosshair']}
        data-annotation-stage
        onpointerdown={startDraw}
        onpointermove={track}
        onpointerup={finish}
        onpointercancel={finish}
      >
        <img
          src={resolve('/(app)/files/[id]', { id: view.id }) + '?inline=1'}
          alt={m.brief_house_pig_twirl({ name: view.name })}
          class="block max-h-[75vh] max-w-full"
          draggable="false"
        />
        {#each annotations as a, i (a.id)}
          {@const r = rectOf(a)}
          <div
            class={[
              'absolute border-2 border-amber-400 bg-amber-300/10',
              !readOnly && 'cursor-move',
              draft?.id === a.id && 'border-sky-500',
            ]}
            style:left="{r.x * 100}%"
            style:top="{r.y * 100}%"
            style:width="{r.width * 100}%"
            style:height="{r.height * 100}%"
            data-annotation-rect={a.id}
            aria-hidden="true"
            onpointerdown={(e) => startMove(e, a)}
          >
            <span
              class="absolute -top-0.5 -left-0.5 rounded-br bg-amber-400 px-1 text-xs font-semibold text-black"
              >{i + 1}</span
            >
          </div>
        {/each}
        {#if draft && !draft.id}
          <div
            class="pointer-events-none absolute border-2 border-dashed border-sky-500"
            style:left="{draft.x * 100}%"
            style:top="{draft.y * 100}%"
            style:width="{draft.width * 100}%"
            style:height="{draft.height * 100}%"
            data-annotation-draft
            aria-hidden="true"
          ></div>
        {/if}
      </div>
    </div>

    <aside class="flex w-full shrink-0 flex-col gap-2 lg:w-80">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-base font-semibold">{m.wacky_nice_fish_heal()}</h2>
        <button {@attach focusOnMount} type="button" class="btn btn-ghost btn-sm" onclick={onclose}
          >{m.major_sleek_macaw_shine()}</button
        >
      </div>
      {#if annotations.length === 0}
        <p class="text-sm text-stone-500">{m.curly_north_sparrow_zoom()}</p>
      {:else}
        <ol class="flex flex-col gap-1 text-sm" data-annotation-list>
          {#each annotations as a, i (a.id)}
            <li class="flex items-start gap-2" data-annotation={a.id}>
              <span class="font-semibold">{i + 1}.</span>
              <div class="min-w-0 flex-1">
                <p class="break-words">{a.message}</p>
                <p class="text-xs text-stone-500">
                  {[a.authorName, dateFormat.format(new Date(a.createdAt))]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              </div>
              {#if !readOnly}
                <button
                  type="button"
                  class="btn btn-ghost btn-xs"
                  disabled={busy}
                  aria-label="{m.even_fluffy_osprey_lend()} {i + 1}"
                  onclick={() => startEdit(a)}>{m.even_fluffy_osprey_lend()}</button
                >
                <button
                  type="button"
                  class="btn btn-ghost btn-xs"
                  disabled={busy}
                  aria-label="{m.plane_small_ocelot_jest()} {i + 1}"
                  onclick={() => remove(a)}>{m.plane_small_ocelot_jest()}</button
                >
              {/if}
            </li>
          {/each}
        </ol>
      {/if}

      {#if !readOnly}
        {#if draft}
          <!-- A group, not a form: this panel may sit inside the record's own form. -->
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            class="flex flex-col gap-2 rounded border border-stone-200 p-2"
            role="group"
            aria-label={draft.id ? m.even_fluffy_osprey_lend() : m.proof_main_mole_believe()}
            data-annotation-form
            onkeydown={(e) => {
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                void save();
              }
            }}
          >
            <label class="flex flex-col text-xs">
              {m.each_north_gull_laugh()}
              <input
                {@attach focusOnMount}
                bind:value={draft.message}
                class="input input-sm"
                maxlength="500"
                required
              />
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="flex flex-col text-xs">
                {m.quaint_flat_mantis_reside()}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  bind:value={() => getPct('x'), (n) => setPct('x', n)}
                  class="input input-sm"
                />
              </label>
              <label class="flex flex-col text-xs">
                {m.heavy_early_sparrow_hike()}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  bind:value={() => getPct('y'), (n) => setPct('y', n)}
                  class="input input-sm"
                />
              </label>
              <label class="flex flex-col text-xs">
                {m.these_noisy_marlin_empower()}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  bind:value={() => getPct('width'), (n) => setPct('width', n)}
                  class="input input-sm"
                />
              </label>
              <label class="flex flex-col text-xs">
                {m.fun_front_lion_cherish()}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  bind:value={() => getPct('height'), (n) => setPct('height', n)}
                  class="input input-sm"
                />
              </label>
            </div>
            <div class="flex gap-2">
              <button type="button" class="btn btn-sm btn-primary" disabled={busy} onclick={save}
                >{m.lime_gross_mole_radiate()}</button
              >
              <button type="button" class="btn btn-ghost btn-sm" onclick={() => (draft = null)}
                >{m.minor_basic_vulture_renew()}</button
              >
            </div>
          </div>
        {:else}
          <p class="text-xs text-stone-500">{m.frail_icy_goose_devour()}</p>
          <button type="button" class="btn w-fit btn-sm" disabled={busy} onclick={startAdd}
            >{m.proof_main_mole_believe()}</button
          >
        {/if}
      {/if}
      {#if error}
        <p class="text-sm text-red-600" role="alert">{error}</p>
      {/if}
    </aside>
  </div>
</div>
