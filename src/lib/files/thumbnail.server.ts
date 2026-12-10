import sharp from 'sharp';
import { isThumbnailableMime } from './limits';

// LIT-31 thumbnails: a small WebP of an uploaded raster image, made once at upload and stored
// as its own blob (the file's metadata `thumbKey`). Never for SVG (not thumbnailable).

/** The longest edge of a thumbnail, in pixels. */
export const THUMB_EDGE = 320;
export const THUMB_MIME = 'image/webp';
/** A decompression-bomb guard: images above this many pixels get no thumbnail. */
const MAX_INPUT_PIXELS = 50_000_000;

export interface Thumbnail {
  body: Uint8Array;
  /** The original image's size (after EXIF orientation). */
  width: number;
  height: number;
}

/**
 * A thumbnail of `body`, or null when the type is not a thumbnailable image or the bytes do not
 * decode as one (the file is still stored; it just has no preview).
 */
export async function makeThumbnail(body: Uint8Array, mime: string): Promise<Thumbnail | null> {
  if (!isThumbnailableMime(mime)) return null;
  try {
    const image = sharp(body, { limitInputPixels: MAX_INPUT_PIXELS, autoOrient: true });
    const meta = await image.metadata();
    const { data } = await image
      .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    const width = meta.autoOrient?.width ?? meta.width;
    const height = meta.autoOrient?.height ?? meta.height;
    if (!width || !height) return null;
    return { body: new Uint8Array(data), width, height };
  } catch {
    return null;
  }
}
