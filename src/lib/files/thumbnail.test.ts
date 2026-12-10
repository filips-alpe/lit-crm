import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { makeThumbnail, THUMB_EDGE } from './thumbnail.server';

const image = (width: number, height: number, format: 'png' | 'jpeg' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: '#0a0' } })
    [format]()
    .toBuffer()
    .then((b) => new Uint8Array(b));

describe('makeThumbnail', () => {
  it('makes a WebP no larger than the edge, keeping the original size and aspect', async () => {
    const thumb = await makeThumbnail(await image(800, 400), 'image/png');
    expect(thumb).not.toBeNull();
    expect(thumb).toMatchObject({ width: 800, height: 400 });
    const meta = await sharp(thumb!.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(THUMB_EDGE);
    expect(meta.height).toBe(THUMB_EDGE / 2);
  });

  it('does not enlarge a small image', async () => {
    const thumb = await makeThumbnail(await image(40, 30, 'jpeg'), 'image/jpeg');
    const meta = await sharp(thumb!.body).metadata();
    expect([meta.width, meta.height]).toEqual([40, 30]);
  });

  it('gives nothing for SVG, a non-image, or bytes that are not the declared image', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(await makeThumbnail(svg, 'image/svg+xml')).toBeNull();
    expect(await makeThumbnail(new TextEncoder().encode('%PDF-1.4'), 'application/pdf')).toBeNull();
    expect(await makeThumbnail(new TextEncoder().encode('not a png'), 'image/png')).toBeNull();
  });
});
