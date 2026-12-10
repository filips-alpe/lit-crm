import { LocalFileStorage } from './local.server';
import { S3FileStorage } from './s3.server';
import type { FileStorage } from './types';

/** Default local directory (gitignored). */
export const DEFAULT_LOCAL_DIR = '.data/files';

export type StorageEnv = Readonly<Record<string, string | undefined>>;

/**
 * The backend the environment asks for:
 *
 * - `FILE_STORAGE=local` (default): `FILE_STORAGE_DIR`, default `.data/files`.
 * - `FILE_STORAGE=s3`: `S3_BUCKET` and `S3_REGION` required; optional
 *   `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE=1`, `S3_PREFIX`, `S3_ACCESS_KEY_ID` +
 *   `S3_SECRET_ACCESS_KEY` (otherwise the SDK's default credential chain).
 *
 * Throws on an unknown backend or missing S3 settings, so a misconfigured
 * deploy fails at the first file request instead of writing somewhere odd.
 */
export function createFileStorage(env: StorageEnv): FileStorage {
  const kind = (env.FILE_STORAGE ?? 'local').trim().toLowerCase() || 'local';
  if (kind === 'local') {
    return new LocalFileStorage(env.FILE_STORAGE_DIR?.trim() || DEFAULT_LOCAL_DIR);
  }
  if (kind === 's3') {
    const bucket = env.S3_BUCKET?.trim();
    const region = env.S3_REGION?.trim();
    if (!bucket || !region) throw new Error('FILE_STORAGE=s3 needs S3_BUCKET and S3_REGION');
    const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
      throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together');
    }
    return S3FileStorage.fromConfig({
      bucket,
      region,
      prefix: env.S3_PREFIX?.trim() || '',
      endpoint: env.S3_ENDPOINT?.trim() || undefined,
      forcePathStyle: ['1', 'true', 'yes'].includes((env.S3_FORCE_PATH_STYLE ?? '').toLowerCase()),
      accessKeyId,
      secretAccessKey,
    });
  }
  throw new Error(`unknown FILE_STORAGE backend: ${kind}`);
}
