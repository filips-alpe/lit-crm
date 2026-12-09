import { setError, type SuperValidated } from 'sveltekit-superforms';
import * as m from '$lib/paraglide/messages.js';
import {
  applyScheduleRules,
  isSchedulable,
  type ScheduleInput,
  type ScheduleErrorKey,
} from '$lib/records/schedule';
import type { FormLayout } from '$lib/forms/layout';

const MESSAGES: Record<ScheduleErrorKey, () => string> = {
  assigneeRequired: () => m.jumpy_acidic_swan_glow(),
  endBeforeStart: () => m.ornate_bright_penguin_lead(),
};

/**
 * Runs the schedule rules for a schedulable type over the values about to be saved. Field errors
 * go onto the form; returns whether the save may go on and the columns the rules decided
 * (`end`/`allDay`) for the caller to merge into the save input. A non-schedulable layout is
 * untouched. `fallbackAssigneeId` is the stored assignee, used when the layout has no assignee field.
 */
export function applySchedule(
  form: SuperValidated<Record<string, unknown>>,
  layout: FormLayout,
  input: ScheduleInput,
  fallbackAssigneeId?: string | null,
): { ok: boolean; values: Record<string, unknown> } {
  if (!isSchedulable(layout)) return { ok: true, values: {} };
  const hasAssignee = layout.fields.some((f) => f.writeTo === 'assigneeId');
  const result = applyScheduleRules(
    { ...input, assigneeId: hasAssignee ? input.assigneeId : (fallbackAssigneeId ?? null) },
    { assigneeField: hasAssignee ? 'assigneeId' : 'start' },
  );
  let ok = true;
  for (const [field, key] of Object.entries(result.errors)) {
    setError(form, field, MESSAGES[key]());
    ok = false;
  }
  const values: Record<string, unknown> = { ...result.values };
  // Only write `end` when the layout owns that column (or the rules cleared it).
  if (!layout.fields.some((f) => f.writeTo === 'end') && values.end !== null) delete values.end;
  return { ok, values };
}
