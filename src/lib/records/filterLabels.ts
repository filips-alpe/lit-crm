import * as m from '$lib/paraglide/messages.js';
import type { AmountColumn } from '$lib/records/listQuery';
import type { DateBasis, PeriodPreset } from '$lib/records/period';

/** Labels of the list filters, shared by the `/data` filter panel and the saved-filter
 *  summaries (LIT-21) so both name a filter the same way. */
export const PERIOD_LABELS: Record<PeriodPreset, () => string> = {
  all: m.many_calm_kestrel_sew,
  today: m.front_bad_dachshund_trim,
  yesterday: m.extra_alert_hyena_dig,
  last7: m.dirty_free_moth_believe,
  month: m.sour_free_javelina_swim,
  year: m.awake_dry_ladybug_rest,
  tomorrow: m.trick_busy_kestrel_skip,
  next7: m.lower_giant_clownfish_exhale,
  next30: m.royal_clean_peacock_embrace,
  future: m.glad_wise_swan_startle,
  past: m.low_cool_ladybug_flop,
};

export const BASIS_LABELS: Record<DateBasis, () => string> = {
  date: m.basic_petty_lion_gulp,
  createdAt: m.fuzzy_stale_jackdaw_hush,
};

export const AMOUNT_LABELS: Record<AmountColumn, () => string> = {
  sum: m.these_grassy_gadfly_clip,
  hours: m.late_elegant_elk_flop,
  total: m.heavy_arable_pigeon_smile,
};
