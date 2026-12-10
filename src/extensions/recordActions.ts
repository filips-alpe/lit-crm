import type { Component } from 'svelte';
import type { BulkActionProps, RecordAction, RecordActionProps } from '$lib/extensions/types';
import BulkBuiltins from '$lib/components/bulk/BulkBuiltins.svelte';
import DuplicateRecord from '$lib/components/bulk/DuplicateRecord.svelte';
import { actionsForPlacement, collectRecordActions } from './collect';

/**
 * Record actions from installed extensions, ordered. Discovered, not registered: any
 * `src/extensions/<id>/recordActions.ts` that exports `recordActions: RecordAction[]` is picked up.
 */
export const extensionRecordActions: RecordAction[] = collectRecordActions(
  import.meta.glob<{ recordActions: RecordAction[] }>('./*/recordActions.ts', { eager: true }),
);

/** Built-in actions, registered through the same mechanism (LIT-26). */
const builtinRecordActions: RecordAction[] = [
  { id: 'core-bulk', placement: 'bulk', order: -100, component: BulkBuiltins },
  { id: 'core-duplicate', placement: 'detail', order: -100, component: DuplicateRecord },
];

/** The actions registered for one placement, e.g. `actionsFor('detail')`. */
export const actionsFor = (placement: string): RecordAction[] =>
  actionsForPlacement([...builtinRecordActions, ...extensionRecordActions], placement);

/** A `detail` action with its component narrowed to the props that placement passes. */
export interface DetailAction {
  id: string;
  component: Component<RecordActionProps>;
}

/** A `bulk` action with its component narrowed to the props that placement passes. */
export interface BulkAction {
  id: string;
  component: Component<BulkActionProps>;
}

/** The `detail` placement: components receive {@link RecordActionProps}. */
export const detailActions = (): DetailAction[] =>
  actionsFor('detail').map((a) => ({
    id: a.id,
    component: a.component as Component<RecordActionProps>,
  }));

/** The `bulk` placement (LIT-26 selection bar): components receive {@link BulkActionProps}. */
export const bulkActions = (): BulkAction[] =>
  actionsFor('bulk').map((a) => ({
    id: a.id,
    component: a.component as Component<BulkActionProps>,
  }));
