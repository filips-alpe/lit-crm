import { prisma } from '$lib/prisma';
import { contextUserId } from '$lib/server/db/context';
import { recordAccess } from '$lib/server/db/amounts';
import { recordVersion } from '$lib/recordMerge';
import { layoutSchema } from '$lib/schemas/types';
import {
  RECORD_TEMPLATE_TYPE_CODE,
  buildTemplate,
  parseTemplateSnapshot,
  serializeTemplateSnapshot,
  templateLabel,
  type TemplateAmounts,
  type TemplateSnapshot,
} from '$lib/records/templates';
import { createRecord } from './records';

// Record templates (LIT-29) are ordinary records of the built-in, system `record-template`
// type: label in `title`, the snapshot JSON in `text`, the amounts the target layout writes in
// the record's own sum / hours / total (so the amount door masks them). No table and no policy
// of their own: private to the creator, shared by grants, owner rule unchanged.

/** The built-in type is missing (its migration did not run, or it was removed). */
export class TemplateTypeMissingError extends Error {
  constructor() {
    super(`The built-in "${RECORD_TEMPLATE_TYPE_CODE}" type is missing`);
    this.name = 'TemplateTypeMissingError';
  }
}

/** The label is empty, blank or too long (see {@link templateLabel}). */
export class TemplateLabelError extends Error {
  constructor() {
    super('Invalid template label');
    this.name = 'TemplateLabelError';
  }
}

/** The target type does not exist or its layout is unusable. */
export class TemplateTargetError extends Error {
  constructor(readonly typeId: string) {
    super(`Cannot make a template of type ${typeId}`);
    this.name = 'TemplateTargetError';
  }
}

export interface RecordTemplate {
  id: string;
  label: string;
  snapshot: TemplateSnapshot;
  /** The amounts as the acting user reads them: all null when masked. */
  amounts: TemplateAmounts;
  amountsMasked: boolean;
  creatorId: string | null;
  version: string;
}

/** Id of the built-in template type. Only a `system` type counts. */
export async function templateTypeId(): Promise<string> {
  const type = await prisma.type.findUnique({
    where: { code: RECORD_TEMPLATE_TYPE_CODE },
    select: { id: true, system: true },
  });
  if (!type?.system) throw new TemplateTypeMissingError();
  return type.id;
}

/**
 * Save a template of type `typeId` from form `values` (keyed by column) and `projectIds`.
 * Required-field validation is skipped: a template's only required field is its label.
 * Created by the acting user, so it is private to them until a grant shares it.
 */
export async function saveTemplate(input: {
  label: string;
  typeId: string;
  values: Record<string, unknown>;
  projectIds?: string[];
}): Promise<RecordTemplate> {
  const label = templateLabel(input.label);
  if (label === null) throw new TemplateLabelError();
  const [templateType, target] = await Promise.all([
    templateTypeId(),
    prisma.type.findUnique({
      where: { id: input.typeId },
      select: { id: true, system: true, layout: true },
    }),
  ]);
  const layout = layoutSchema.safeParse(target?.layout);
  if (!target || target.system || !layout.success) throw new TemplateTargetError(input.typeId);

  const { snapshot, amounts } = buildTemplate(
    target.id,
    layout.data,
    input.values,
    input.projectIds ?? [],
  );
  const created = await createRecord({
    typeId: templateType,
    title: label,
    text: serializeTemplateSnapshot(snapshot),
    creatorId: contextUserId() ?? null,
    ...amounts,
  });
  return {
    id: created.id,
    label,
    snapshot,
    amounts: { sum: created.sum, hours: created.hours, total: created.total },
    amountsMasked: created.amountsMasked,
    creatorId: created.creatorId,
    version: recordVersion(created.updatedAt),
  };
}

/** The active templates the acting user may read whose target is `typeId`, by label. */
export async function listTemplatesForType(typeId: string): Promise<RecordTemplate[]> {
  const templateType = await templateTypeId();
  const rows = await prisma.record.findMany({
    where: { typeId: templateType, status: 'ACTIVE' },
    orderBy: [{ title: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, title: true, text: true, creatorId: true, updatedAt: true },
  });
  const parsed = rows.flatMap((row) => {
    const snapshot = parseTemplateSnapshot(row.text);
    return snapshot && snapshot.typeId === typeId ? [{ row, snapshot }] : [];
  });
  const access = await recordAccess(parsed.map((p) => p.row.id));
  return parsed.map(({ row, snapshot }) => {
    const a = access.get(row.id);
    return {
      id: row.id,
      label: row.title ?? '',
      snapshot,
      amounts: { sum: a?.sum ?? null, hours: a?.hours ?? null, total: a?.total ?? null },
      amountsMasked: a?.amountsMasked ?? true,
      creatorId: row.creatorId,
      version: recordVersion(row.updatedAt),
    };
  });
}
