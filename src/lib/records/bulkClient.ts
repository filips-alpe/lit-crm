import { deserialize } from '$app/forms';

export type BulkOp = 'field' | 'project' | 'deactivate' | 'restore' | 'duplicate';
export type BulkReason = 'forbidden' | 'validation' | 'conflict' | 'not_found';

export interface BulkOutcome {
  op: BulkOp;
  ok: string[];
  failed: { id: string; reason: BulkReason }[];
  created: { sourceId: string; id: string }[];
}

const ACTION: Record<BulkOp, string> = {
  field: 'bulkField',
  project: 'bulkProject',
  deactivate: 'bulkDeactivate',
  restore: 'bulkRestore',
  duplicate: 'bulkDuplicate',
};

/** Post one bulk operation to the `/data` form action; `null` when the request was refused. */
export async function runBulk(
  op: BulkOp,
  ids: string[],
  fields: Record<string, string> = {},
): Promise<BulkOutcome | null> {
  const body = new FormData();
  body.set('ids', JSON.stringify(ids));
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  try {
    const res = await fetch(`/data?/${ACTION[op]}`, {
      method: 'POST',
      body,
      headers: { 'x-sveltekit-action': 'true' },
    });
    const result = deserialize(await res.text());
    if (result.type !== 'success') return null;
    const data = result.data as { bulk?: BulkOutcome } | undefined;
    return data?.bulk ?? null;
  } catch {
    return null;
  }
}
