<script lang="ts">
  import type { HistoryEntry, HistoryPage } from '$lib/history/types';
  import { historyColumnLabel, historyDisplay } from '$lib/history/format';
  import * as m from '$lib/paraglide/messages.js';

  let {
    recordId,
    history,
    layout,
    historyUrl = `/data/${encodeURIComponent(recordId)}/history`,
  }: {
    recordId: string;
    history: HistoryPage;
    layout: { fields: { label: string; writeTo: string }[] };
    /** Where older pages come from (a project's page passes its own endpoint). */
    historyUrl?: string;
  } = $props();

  // The page the load shipped, then older pages appended as they are asked for. The record
  // page re-mounts this panel per record, so the first page is only read once.
  // svelte-ignore state_referenced_locally
  let entries = $state<HistoryEntry[]>(history.entries);
  // svelte-ignore state_referenced_locally
  let nextBefore = $state<string | null>(history.nextBefore);
  let loading = $state(false);
  let failed = $state(false);

  async function loadMore() {
    if (loading || !nextBefore) return;
    loading = true;
    failed = false;
    try {
      const res = await fetch(`${historyUrl}?before=${nextBefore}`);
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as HistoryPage;
      const seen = new Set(entries.map((e) => e.id));
      entries = [...entries, ...page.entries.filter((e) => !seen.has(e.id))];
      nextBefore = page.nextBefore;
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
  }

  const text = $derived({
    empty: m.legal_tired_pelican_love(),
    hidden: m.dry_candid_lion_enrich(),
    untitled: m.large_brief_cobra_laugh(),
    unknownUser: m.home_keen_blackbird_strive(),
  });
  const labels = (cols: string[]) => cols.map((c) => historyColumnLabel(c, layout)).join(', ');

  function summary(e: HistoryEntry): string {
    const actor = e.actorName ?? m.home_keen_blackbird_strive();
    if (e.kind === 'link') {
      const project = e.projectCode ?? '';
      return e.action === 'DELETE'
        ? m.arable_same_penguin_wave({ actor, project })
        : m.novel_many_mole_adapt({ actor, project });
    }
    if (e.kind === 'file') {
      const name = e.fileName ?? '';
      if (e.action === 'INSERT') return m.giant_sharp_flea_fond({ actor, name });
      if (e.action === 'DELETE') return m.trick_legal_jaguar_scold({ actor, name });
      if (e.changed.includes('status'))
        return e.values.status === 'INACTIVE'
          ? m.flat_each_hyena_feel({ actor, name })
          : m.extra_cozy_gecko_mix({ actor, name });
      return m.sunny_good_marlin_hack({ actor, name });
    }
    switch (e.action) {
      case 'INSERT':
        return m.ago_trite_pelican_pull({ actor });
      case 'DELETE':
        return m.even_brave_vole_startle({ actor });
      case 'REDACT':
        return m.cuddly_dirty_opossum_boost({ actor, fields: labels(e.changed) });
      default:
        // A status change is a soft delete or a restore (LIT-23), not an edit of a field.
        if (e.changed.includes('status') && e.values.status === 'INACTIVE')
          return m.even_brave_vole_startle({ actor });
        if (e.changed.includes('status') && e.values.status === 'ACTIVE')
          return m.weary_minor_dachshund_foster({ actor });
        return m.nice_cuddly_seal_jolt({ actor, fields: labels(e.changed) });
    }
  }
</script>

<section class="mt-6" aria-labelledby="record-history-heading" data-testid="record-history">
  <h2 id="record-history-heading" class="text-sm font-semibold text-stone-700">
    {m.alert_many_koala_promise()}
  </h2>
  {#if entries.length === 0}
    <p class="mt-2 text-sm text-stone-500">{m.proud_gray_tern_pet()}</p>
  {:else}
    <ol class="mt-2 divide-y divide-stone-200 rounded border border-stone-200 bg-white">
      {#each entries as e (e.id)}
        <li class="px-3 py-2 text-sm" data-action={e.action} data-kind={e.kind}>
          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
            <span class="text-stone-800">{summary(e)}</span>
            <time class="text-xs text-stone-500 tabular-nums" datetime={e.at}>
              {new Date(e.at).toLocaleString()}
            </time>
          </div>
          {#if e.action === 'UPDATE' && e.kind === 'record'}
            <dl class="mt-1 text-xs text-stone-600">
              {#each e.changed.filter((c) => c !== 'status' && (c in e.values || c in e.refs)) as col (col)}
                <div class="flex gap-2">
                  <dt class="font-medium">{historyColumnLabel(col, layout)}</dt>
                  <dd class="min-w-0 break-words">
                    {historyDisplay(col, e.values[col], e.refs[col], text)}
                  </dd>
                </div>
              {/each}
            </dl>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
  {#if nextBefore}
    <button
      type="button"
      class="mt-2 text-sm text-stone-600 underline hover:text-stone-900 disabled:opacity-50"
      disabled={loading}
      onclick={loadMore}
      data-testid="history-more"
    >
      {m.pretty_few_mayfly_engage()}
    </button>
  {/if}
  {#if failed}
    <p class="mt-1 text-sm text-red-700" role="alert">{m.wild_away_javelina_cherish()}</p>
  {/if}
</section>
