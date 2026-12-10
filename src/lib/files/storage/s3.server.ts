import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { assertStorageKey } from './keys';
import type { FileStorage, HeadUrlOptions, StoredBlob } from './types';
import { MAX_FILE_BYTES } from '../limits';

export interface S3StorageConfig {
  bucket: string;
  /** Optional key prefix inside the bucket, e.g. `lit-crm/`. */
  prefix?: string;
  region: string;
  /** S3-compatible endpoint (MinIO, R2, ...); omit for AWS. */
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

/** Default lifetime of a presigned GET: one minute, enough to follow a redirect. */
export const S3_SIGNED_URL_SECONDS = 60;

/**
 * Blobs in an S3-compatible bucket. Downloads are presigned GETs handed out
 * only after the app has authorised the request, carrying the app's
 * Content-Disposition and Content-Type.
 */
export class S3FileStorage implements FileStorage {
  readonly kind = 's3' as const;

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly prefix = '',
  ) {}

  static fromConfig(config: S3StorageConfig): S3FileStorage {
    const client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials:
        config.accessKeyId && config.secretAccessKey
          ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
          : undefined,
    });
    return new S3FileStorage(client, config.bucket, config.prefix ?? '');
  }

  private objectKey(key: string): string {
    return this.prefix + assertStorageKey(key);
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    if (body.byteLength > MAX_FILE_BYTES) throw new Error('blob exceeds MAX_FILE_BYTES');
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.objectKey(key),
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
      }),
    );
  }

  async get(key: string): Promise<StoredBlob | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: this.objectKey(key) }),
      );
      if (!out.Body) return null;
      return {
        body: out.Body.transformToWebStream() as ReadableStream<Uint8Array>,
        size: out.ContentLength ?? null,
        contentType: out.ContentType ?? null,
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    // S3 DeleteObject succeeds for a missing key.
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.objectKey(key) }),
    );
  }

  async headUrl(key: string, options: HeadUrlOptions): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: this.objectKey(key),
      ResponseContentDisposition: options.contentDisposition,
      ResponseContentType: options.contentType,
      ResponseCacheControl: 'private, no-store',
    });
    return getSignedUrl(this.client, command, {
      expiresIn: options.expiresIn ?? S3_SIGNED_URL_SECONDS,
    });
  }
}

function isMissing(error: unknown): boolean {
  if (error instanceof S3ServiceException) {
    return error.name === 'NoSuchKey' || error.$metadata.httpStatusCode === 404;
  }
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'NoSuchKey'
  );
}
