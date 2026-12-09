<script lang="ts">
  import * as m from '$lib/paraglide/messages.js';
  import { AMOUNT_LABELS, BASIS_LABELS, PERIOD_LABELS } from '$lib/records/filterLabels';
  import type { SavedFilterCriterion } from '$lib/records/savedFilters';

  /** A readable summary of a saved filter's criteria (LIT-21). Ids the user may not read, or
   *  that no longer exist, arrive as `null` labels and show as 'unknown'. */
  let { criteria }: { criteria: SavedFilterCriterion[] } = $props();

  const named = (label: string | null) => label ?? m.aloof_lost_crow_walk();

  function range(min: number | null, max: number | null): string {
    if (min !== null && min === max) return `= ${min}`;
    if (min !== null && max !== null) return `${min} – ${max}`;
    return min !== null ? `≥ ${min}` : `≤ ${max}`;
  }

  function part(c: SavedFilterCriterion): { label: string; value: string } {
    switch (c.kind) {
      case 'search':
        return { label: m.muddy_cozy_marmot_rise(), value: c.value };
      case 'period':
        return {
          label: m.caring_stale_jannes_arise(),
          value: `${PERIOD_LABELS[c.period]()} (${BASIS_LABELS[c.basis]()})`,
        };
      case 'id':
        return { label: m.lazy_tasty_jan_stop(), value: c.value };
      case 'types':
        return { label: m.vivid_quaint_shell_spin(), value: c.labels.map(named).join(', ') };
      case 'projects':
        return { label: m.bald_brief_alpaca_fry(), value: c.labels.map(named).join(', ') };
      case 'creator':
        return { label: m.warm_spry_okapi_ascend(), value: named(c.label) };
      case 'assignee':
        return { label: m.noisy_small_falcon_mop(), value: named(c.label) };
      case 'correspondent':
        return { label: m.mean_equal_rook_charm(), value: c.value };
      case 'text':
        return { label: `${m.active_alert_barbel_assure()} (${c.column})`, value: c.value };
      case 'amount':
        return { label: AMOUNT_LABELS[c.column](), value: range(c.min, c.max) };
      case 'deleted':
        return { label: m.strong_nice_hare_enchant(), value: '' };
      case 'sort':
        return {
          label: m.proud_witty_parrot_conquer(),
          value: `${BASIS_LABELS[c.by]()}, ${c.dir === 'old' ? m.raw_helpful_pelican_agree() : m.flaky_clear_hedgehog_snip()}`,
        };
      case 'size':
        return { label: m.bright_cool_chicken_sway(), value: String(c.value) };
    }
  }
</script>

{#if criteria.length === 0}
  <span class="text-xs text-stone-500">{m.fresh_helpful_lizard_harbor()}</span>
{:else}
  <ul class="flex flex-wrap gap-1 text-xs" data-testid="saved-filter-summary">
    {#each criteria as c, i (i)}
      {@const p = part(c)}
      <li class="rounded bg-stone-100 px-1.5 py-0.5 text-stone-700">
        <span class="text-stone-500">{p.label}</span>{#if p.value}: {p.value}{/if}
      </li>
    {/each}
  </ul>
{/if}
