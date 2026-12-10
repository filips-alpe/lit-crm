import { describe, expect, it } from 'vitest';
import {
  annotationMessageSchema,
  annotationRectSchema,
  annotationSchema,
  fileBlobKeys,
  parseFileMeta,
  serializeFileMeta,
} from './meta';

const k1 = '0b5f3c1e-8a7d-4c2b-9e6f-1a2b3c4d5e6f';
const k2 = '1c6a4d2f-9b8e-4d3c-8f7a-2b3c4d5e6f70';

describe('file metadata', () => {
  it('round-trips and rejects malformed JSON or shapes', () => {
    const text = serializeFileMeta({ size: 3, width: 10, height: 5, thumbKey: k2 });
    expect(parseFileMeta(text)).toEqual({ size: 3, width: 10, height: 5, thumbKey: k2 });
    expect(parseFileMeta(null)).toBeNull();
    expect(parseFileMeta('{')).toBeNull();
    expect(parseFileMeta('{"size":-1}')).toBeNull();
    expect(parseFileMeta('{"size":1,"thumbKey":"../x"}')).toBeNull();
    expect(() => serializeFileMeta({ size: 1.5 })).toThrow();
  });

  it('names the body blob and the thumbnail blob, each once', () => {
    const meta = serializeFileMeta({ size: 1, thumbKey: k2 });
    expect(fileBlobKeys([`storage:${k1}`], meta)).toEqual([k1, k2]);
    expect(fileBlobKeys(['itcrm:Data:1', `storage:${k1}`], null)).toEqual([k1]);
    expect(fileBlobKeys(['storage:not-a-key'], 'junk')).toEqual([]);
  });
});

describe('annotation schema', () => {
  const ok = { x: 0.1, y: 0.2, width: 0.5, height: 0.3 };
  it('accepts rectangles inside the image, edges included', () => {
    expect(annotationRectSchema.safeParse(ok).success).toBe(true);
    expect(annotationRectSchema.safeParse({ x: 0, y: 0, width: 1, height: 1 }).success).toBe(true);
  });
  it('rejects empty, outside, negative and non-finite rectangles', () => {
    for (const r of [
      { ...ok, width: 0 },
      { ...ok, height: 0 },
      { ...ok, x: 0.6 },
      { ...ok, y: 0.9 },
      { ...ok, x: -0.1 },
      { ...ok, width: 1.5 },
      { ...ok, x: Number.NaN },
    ]) {
      expect(annotationRectSchema.safeParse(r).success).toBe(false);
    }
  });
  it('trims messages and refuses empty or over-long ones', () => {
    expect(annotationMessageSchema.parse('  hi  ')).toBe('hi');
    expect(annotationMessageSchema.safeParse('   ').success).toBe(false);
    expect(annotationMessageSchema.safeParse('x'.repeat(501)).success).toBe(false);
    expect(annotationMessageSchema.safeParse('x'.repeat(500)).success).toBe(true);
  });
  it('round-trips annotations through the file metadata', () => {
    const a = {
      id: '2d7b5e3a-0c9f-4e4d-9a8b-3c4d5e6f7a81',
      ...ok,
      message: 'scratch',
      authorId: null,
      authorName: null,
      createdAt: '2026-12-10T10:00:00.000Z',
    };
    expect(annotationSchema.safeParse(a).success).toBe(true);
    const meta = { size: 1, primary: true, annotations: [a] };
    expect(parseFileMeta(serializeFileMeta(meta))).toEqual(meta);
    expect(parseFileMeta(JSON.stringify({ size: 1, annotations: [{ ...a, x: 2 }] }))).toBeNull();
  });
});
