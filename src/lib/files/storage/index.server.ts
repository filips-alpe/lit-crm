import { env } from '$env/dynamic/private';
import { createFileStorage } from './config.server';
import type { FileStorage } from './types';

let storage: FileStorage | null = null;

/** The app's file storage, chosen once from the environment. */
export function fileStorage(): FileStorage {
  storage ??= createFileStorage(env);
  return storage;
}

/** Tests swap the backend (e.g. a temp-dir local store). */
export function setFileStorageForTests(next: FileStorage | null): void {
  storage = next;
}

export type { FileStorage, StoredBlob, HeadUrlOptions } from './types';
export { newStorageKey, storageReference, storageKeyFromReferences } from './keys';
