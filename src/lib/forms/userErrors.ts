import * as m from '$lib/paraglide/messages.js';
import type { AdminUserErrorCode, FieldErrorCodes } from '$lib/schemas/adminUser';

const messages: Record<AdminUserErrorCode, () => string> = {
  required: m.good_minor_gull_buzz,
  tooLong: m.hour_royal_oryx_pause,
  spaces: m.vexed_candid_chipmunk_boost,
  color: m.mean_sharp_scallop_approve,
  taken: m.pretty_nice_owl_mop,
};

/** Translated field errors for the user forms (LIT-24). */
export function userFieldErrors<F extends string>(
  codes: FieldErrorCodes<F>,
): Partial<Record<F, string>> {
  const out: Partial<Record<F, string>> = {};
  for (const [field, code] of Object.entries(codes) as [F, AdminUserErrorCode | undefined][]) {
    if (code) out[field] = messages[code]();
  }
  return out;
}
