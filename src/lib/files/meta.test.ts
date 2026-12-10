import { describe, expect, it } from 'vitest';
import { fileBlobKeys, parseFileMeta, serializeFileMeta } from './meta';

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
