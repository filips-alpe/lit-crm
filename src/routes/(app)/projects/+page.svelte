<script lang="ts">
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import { formatDate } from '$lib/utils/formatDate';
  import type { ActionData, PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';

  let { data, form }: { data: PageData; form?: ActionData } = $props();

  const personName = (p: { name: string; username: string } | null) =>
    p ? p.name || p.username : '';
</script>

<svelte:head><title>{m.mellow_vexed_liger_aspire()}</title></svelte:head>

<h2 class="my-3 text-center text-lg font-semibold">{m.mellow_vexed_liger_aspire()}</h2>

<div class="mx-auto w-full max-w-[820px] px-3 sm:px-4">
  {#if form?.error}
    <div role="alert" class="mb-3 alert alert-error">{form.error}</div>
  {/if}

  <form method="GET" class="mb-3 flex flex-wrap items-end gap-2" data-sveltekit-keepfocus>
    <label class="flex flex-col gap-1 text-xs">
      <span>{m.few_loved_hare_breathe()}</span>
      <input name="code" class="input input-sm" value={data.filter.code} />
    </label>
    <label class="flex flex-col gap-1 text-xs">
      <span>{m.flaky_orange_firefox_type()}</span>
      <input name="description" class="input input-sm" value={data.filter.description} />
    </label>
    <label class="flex flex-col gap-1 text-xs">
      <span>{m.east_silly_moth_agree()}</span>
      <select name="sort" class="select select-sm" value={data.filter.sort}>
        <option value="code">{m.few_loved_hare_breathe()}</option>
        <option value="newest">{m.proof_cozy_florian_mop()}</option>
      </select>
    </label>
    <button class="btn btn-sm">{m.steep_maroon_earthworm_explore()}</button>
  </form>

  <ul id="ProjectsList" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
    <li class="col-span-full">
      <a
        href={resolve('/(app)/projects/new')}
        class="flex min-h-[64px] items-center justify-center gap-3 rounded-xl border border-dashed border-stone-300 bg-white px-6 py-4 text-sm font-medium text-stone-700 hover:border-solid hover:border-emerald-300 hover:text-emerald-900"
      >
        <span aria-hidden="true">+</span>
        <span>{m.north_spicy_jay_wave()}</span>
      </a>
    </li>

    {#each data.rows as row (row.id)}
      {@const inactive = row.status === 'INACTIVE'}
      <li class="relative" data-testid="project-row">
        <a
          id={`project-${row.id}`}
          href={resolve('/(app)/projects/[id]', { id: row.id })}
          class={[
            'flex h-full items-stretch overflow-hidden rounded-xl border bg-white transition-all duration-200 hover:-translate-y-px hover:shadow-md',
            inactive ? 'border-stone-200 text-stone-400' : 'border-stone-200',
          ]}
        >
          <div
            class="w-3 shrink-0 self-stretch"
            style:background-color={row.color}
            style:opacity={inactive ? 0.4 : undefined}
            data-testid="project-color"
          ></div>
          <div class="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-4 py-3 pb-8">
            <div class="flex items-center gap-2">
              <div class={['truncate text-sm font-semibold', inactive && 'line-through']}>
                {row.code}
              </div>
              <span
                class={[
                  'shrink-0 rounded px-1.5 py-0.5 text-xs',
                  inactive ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700',
                ]}>{inactive ? m.tiny_this_ant_gaze() : m.orange_mild_rabbit_drum()}</span
              >
            </div>
            {#if row.description}
              <div class="truncate text-xs text-stone-500">{row.description}</div>
            {/if}
            <div class="text-xs text-stone-500">
              {m.key_sea_seal_slide()}: {personName(row.creator)}
              {#if row.assignee}
                · {m.agent_crazy_rook_greet()}: {personName(row.assignee)}
              {/if}
            </div>
            <div class="text-xs text-stone-500">
              {m.fair_flaky_osprey_absorb({ count: row.recordCount })} · {m.dirty_calm_firefox_taste(
                {
                  date: formatDate(row.createdAt),
                },
              )}
            </div>
          </div>
        </a>
        <!-- Siblings of the card link: a form may not nest inside an <a>. -->
        {#if row.canWrite}
          <form
            method="POST"
            action={inactive ? '?/restore' : '?/deactivate'}
            use:enhance
            class="absolute right-1.5 bottom-1.5"
          >
            <input type="hidden" name="id" value={row.id} />
            <button
              class="btn btn-ghost btn-xs"
              aria-label={inactive
                ? m.happy_dizzy_gull_kiss({ code: row.code })
                : m.arable_glad_badger_animate({ code: row.code })}
            >
              {inactive ? m.home_real_orangutan_clasp() : m.weary_quiet_kitten_pat()}
            </button>
          </form>
        {/if}
      </li>
    {:else}
      <li class="col-span-full text-center text-sm text-stone-500">{m.dark_agent_hare_belong()}</li>
    {/each}
  </ul>
</div>
