import { error, fail, redirect } from '@sveltejs/kit';
import { message, superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import type { Actions, PageServerLoad } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import {
  getCorrespondenceNeighbors,
  getRecordById,
  listCorrespondenceMap,
  updateRecord,
  deactivateRecord,
  restoreRecord,
  purgeRecord,
  RecordNotInactiveError,
  validateRecordRelations,
  type UpdateRecordInput,
} from '$lib/server/repos/records';
import {
  buildRecordEditSchema,
  editBaseJson,
  recordFormId,
  toSaveInput,
  valuesFromRecord,
} from '$lib/forms/layout';
import type { FormLayout } from '$lib/forms/layout';
import { layoutSchema } from '$lib/schemas/types';
import { listRecordHistory } from '$lib/server/repos/history';
import type { HistoryPage } from '$lib/history/types';
import { buildRecordFormOptions } from '$lib/server/recordFormOptions';
import { applyInvalidDateError, applyRecordRelationErrors } from '$lib/server/forms/relationErrors';
import { AMOUNT_COLUMNS, withoutMaskedAmounts } from '$lib/fields/amounts';
import { ForbiddenError } from '$lib/server/db/errors';
import { RecordConflictError, recordVersion, type RecordFields } from '$lib/recordMerge';
import type { RecordConflictMessage } from '$lib/forms/conflict';
import { applySchedule } from '$lib/server/forms/scheduleErrors';
import * as m from '$lib/paraglide/messages.js';
import { handedOffLocation } from '$lib/records/handOff';
import { saveTemplate, TemplateLabelError, TemplateTargetError } from '$lib/server/repos/templates';

function parseLayout(raw: unknown): FormLayout {
  const parsed = layoutSchema.safeParse(raw);
  return parsed.success ? parsed.data : { fields: [] };
}

type LoadedRecord = NonNullable<Awaited<ReturnType<typeof getRecordById>>>;

/** The edit form for a record, carrying the version and base values the save will check. */
async function editForm(record: LoadedRecord, layout: FormLayout) {
  const form = await superValidate(
    {
      ...valuesFromRecord(layout, record),
      projectIds: record.projects.map((p) => p.projectId),
    },
    zod4(buildRecordEditSchema(layout)),
    // Per-record form id: flipping the modal between letters mounts the next
    // detail form before the previous one is gone, and same-schema forms would
    // otherwise share superforms' schema-derived id.
    { id: recordFormId(record.id) },
  );
  const meta = form.data as { _version?: string; _base?: string };
  meta._version = recordVersion(record.updatedAt);
  meta._base = editBaseJson(form.data);
  return form;
}

function parseBase(raw: string | undefined): RecordFields | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as RecordFields)
      : undefined;
  } catch {
    return undefined;
  }
}

export const load: PageServerLoad = async (event) => {
  const user = requireUser(event);
  // A record the user may not read is indistinguishable from a missing one.
  const record = await getRecordById(event.params.id);
  if (!record) error(404, m.cozy_late_capybara_greet());

  const layout = parseLayout(record.type.layout);
  // Amounts the user cannot see are neither validated nor saved.
  const formLayout = withoutMaskedAmounts(layout, record.amountsMasked);
  const form = await editForm(record, formLayout);

  // The correspondence thread this letter belongs to (its from↔to stack); empty
  // unless both endpoints are set. The letter renderer surfaces it. The map plots
  // every letter of the type that carries coordinates; only fetched for types that
  // map a location field, other detail views ignore it.
  const hasLocation = layout.fields.some((f) => f.kind === 'location');
  const [thread, letters, options, history] = await Promise.all([
    getCorrespondenceNeighbors({
      id: record.id,
      from: record.from ?? '',
      to: record.to ?? '',
      typeId: record.typeId,
    }),
    hasLocation ? listCorrespondenceMap({ typeId: record.typeId }) : [],
    buildRecordFormOptions(layout, {
      excludeRecordId: record.id,
      values: form.data as Record<string, unknown>,
      access: {
        readOnly: !record.canWrite,
        lockCreator: !user.isAdmin,
        maskedColumns: record.amountsMasked ? [...AMOUNT_COLUMNS] : [],
      },
    }),
    // The history is a side panel: the record page still opens when the door fails.
    listRecordHistory(record.id).catch((err): HistoryPage => {
      console.error('record history failed', err);
      return { entries: [], nextBefore: null };
    }),
  ]);

  const type = {
    id: record.type.id,
    code: record.type.code,
    color: record.type.color,
    iconSeed: record.type.iconSeed,
    rendererId: record.type.rendererId ?? null,
    layout,
  };

  return { record, type, form, layout, thread, letters, options, history };
};

export const actions: Actions = {
  save: async (event) => {
    const user = requireUser(event);
    const record = await getRecordById(event.params.id);
    if (!record) error(404, m.cozy_late_capybara_greet());

    const layout = withoutMaskedAmounts(parseLayout(record.type.layout), record.amountsMasked);
    const form = await superValidate(event.request, zod4(buildRecordEditSchema(layout)), {
      id: recordFormId(record.id),
    });
    if (!form.valid) return fail(400, { form });
    if (!record.canWrite)
      return message(form, { error: m.best_slimy_barbel_peek() }, { status: 403 });
    // The form carries the version it was loaded at; a save without one could overwrite blindly.
    const meta = form.data as { _version?: string; _base?: string };
    const expectedVersion = meta._version;
    if (!expectedVersion) return fail(400, { form });

    const saveInput = toSaveInput(layout, form.data) as UpdateRecordInput;
    // Only an admin changes the creator (the database refuses it for everyone else).
    if (!user.isAdmin) delete saveInput.creatorId;

    const schedule = applySchedule(form, layout, saveInput, record.assigneeId);
    if (!schedule.ok) return fail(400, { form });
    Object.assign(saveInput, schedule.values);

    const projectIds = (form.data.projectIds as string[] | undefined) ?? [];
    const relationErrors = await validateRecordRelations(
      {
        creatorId: saveInput.creatorId,
        assigneeId: saveInput.assigneeId,
        ownerId: saveInput.ownerId,
        recordId: saveInput.recordId,
        projectIds,
      },
      { currentId: record.id },
    );
    if (relationErrors) {
      applyRecordRelationErrors(form, relationErrors);
      return fail(400, { form });
    }

    let written;
    try {
      written = await updateRecord(
        record.id,
        { ...saveInput, projectIds },
        { expectedVersion, base: parseBase(meta._base) },
      );
    } catch (err) {
      if (err instanceof RecordConflictError) {
        const columns = new Map(layout.fields.map((f) => [f.writeTo, f.label]));
        columns.set('projectIds', m.misty_fluffy_wolf_pinch());
        const conflict: RecordConflictMessage = {
          deleted: err.deleted,
          version:
            err.current && err.current.updatedAt instanceof Date
              ? recordVersion(err.current.updatedAt)
              : null,
          fields: err.conflicts
            .filter((c) => columns.has(c.field))
            .map((c) => ({ ...c, label: columns.get(c.field) ?? c.field })),
        };
        return message(form, { conflict }, { status: 409 });
      }
      if (err instanceof ForbiddenError)
        return message(form, { error: m.best_slimy_barbel_peek() }, { status: 403 });
      if (!applyInvalidDateError(form, err)) throw err;
      return fail(400, { form });
    }
    // Handed to someone else (LIT-25): the writer cannot read it any more, so leave for the list.
    if ('handedOff' in written && saveInput.ownerId)
      redirect(303, handedOffLocation(saveInput.ownerId));
    // Hand back the record as stored now (a merge may have pulled in someone else's changes),
    // with its new version, so the next save is checked against what the editor sees.
    const fresh = (await getRecordById(record.id)) ?? record;
    return message(await editForm(fresh, layout), { saved: true });
  },

  // Save as template (LIT-29): snapshot the stored record (not unsaved edits) under a label.
  template: async (event) => {
    requireUser(event);
    const record = await getRecordById(event.params.id);
    if (!record) error(404, m.cozy_late_capybara_greet());
    const raw = (await event.request.formData()).get('label');
    const layout = withoutMaskedAmounts(parseLayout(record.type.layout), record.amountsMasked);
    try {
      const saved = await saveTemplate({
        label: typeof raw === 'string' ? raw : '',
        typeId: record.typeId,
        values: valuesFromRecord(layout, record),
        projectIds: record.projects.map((p) => p.projectId),
      });
      return { templateSaved: { id: saved.id, label: saved.label } };
    } catch (err) {
      if (err instanceof TemplateLabelError) return fail(400, { templateError: 'label' as const });
      if (err instanceof TemplateTargetError)
        return fail(400, { templateError: 'target' as const });
      throw err;
    }
  },

  // Delete on a record soft-deletes it (LIT-23): it goes INACTIVE and can be restored or purged.
  delete: async (event) => {
    requireUser(event);
    await asWriter(event.params.id, () => deactivateRecord(event.params.id));
    redirect(303, '/data');
  },

  // Restore brings a deleted record back; its page then shows it as active again.
  restore: async (event) => {
    requireUser(event);
    await asWriter(event.params.id, () => restoreRecord(event.params.id));
    redirect(303, `/data/${encodeURIComponent(event.params.id)}`);
  },

  // Purge removes a deleted record for good. An active record is never purged.
  purge: async (event) => {
    requireUser(event);
    try {
      await asWriter(event.params.id, () => purgeRecord(event.params.id));
    } catch (err) {
      if (err instanceof RecordNotInactiveError) return fail(409, { purgeRefused: true });
      throw err;
    }
    redirect(303, '/data');
  },
};

/** Runs a status change on a record the user can read: an unreadable or missing record is a
 *  404, a missing write grant a 403. */
async function asWriter<T>(id: string, write: () => Promise<T>): Promise<T> {
  if (!(await getRecordById(id))) error(404, m.cozy_late_capybara_greet());
  try {
    return await write();
  } catch (err) {
    if (err instanceof ForbiddenError) error(403, m.best_slimy_barbel_peek());
    throw err;
  }
}
