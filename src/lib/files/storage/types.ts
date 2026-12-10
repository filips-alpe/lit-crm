// LIT-31 blob storage. A file record's `references` holds `storage:<key>`; the
// key is generated here (a random uuid), never taken from the user.

export interface StoredBlob {
  /** The bytes, streamed. */
  body: ReadableStream<Uint8Array>;
  /** Size in bytes, when the backend knows it. */
  size: number | null;
  /** The type the blob was stored with. */
  contentType: string | null;
}

export interface HeadUrlOptions {
  /** `Content-Disposition` the response must carry. */
  contentDisposition: string;
  /** `Content-Type` the response must carry. */
  contentType: string;
  /** Lifetime of a signed URL, in seconds. */
  expiresIn?: number;
}

/**
 * Where blobs live. Callers authorise BEFORE calling get/headUrl: the storage
 * layer knows nothing about records or users.
 */
export interface FileStorage {
  readonly kind: 'local' | 's3';
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** The blob, or null when no blob has that key. */
  get(key: string): Promise<StoredBlob | null>;
  /** Removes the blob; a missing blob is not an error. */
  delete(key: string): Promise<void>;
  /**
   * A short-lived URL the browser may fetch the blob from directly (a presigned
   * GET), or null when the server must stream it itself (local disk).
   */
  headUrl(key: string, options: HeadUrlOptions): Promise<string | null>;
}

/** Raised for a malformed key (never user input, so this is a bug). */
export class StorageKeyError extends Error {
  constructor(key: string) {
    super(`invalid storage key: ${JSON.stringify(key).slice(0, 80)}`);
    this.name = 'StorageKeyError';
  }
}
