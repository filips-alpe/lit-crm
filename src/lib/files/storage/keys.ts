import { StorageKeyError } from './types';

const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REFERENCE_PREFIX = 'storage:';

/** A fresh random storage key (uuid v4). */
export function newStorageKey(): string {
  return crypto.randomUUID();
}

export function isStorageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

/** Throws unless `key` is a key this module could have generated. */
export function assertStorageKey(key: string): string {
  if (!isStorageKey(key)) throw new StorageKeyError(key);
  return key;
}

/** The `references` entry a file record stores for its blob. */
export function storageReference(key: string): string {
  return REFERENCE_PREFIX + assertStorageKey(key);
}

/** The blob key in a file record's `references`, or null. */
export function storageKeyFromReferences(references: readonly string[]): string | null {
  for (const ref of references) {
    if (!ref.startsWith(REFERENCE_PREFIX)) continue;
    const key = ref.slice(REFERENCE_PREFIX.length);
    if (isStorageKey(key)) return key;
  }
  return null;
}
