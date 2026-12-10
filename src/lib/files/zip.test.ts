import { describe, expect, it } from 'vitest';
import { zipEntryNames, zipFileName } from './zip';

describe('zipEntryNames', () => {
  it('keeps unique names as they are', () => {
    expect(zipEntryNames(['a.pdf', 'b.png'])).toEqual(['a.pdf', 'b.png']);
  });

  it('numbers repeats before the extension, case-insensitively', () => {
    expect(zipEntryNames(['a.pdf', 'A.pdf', 'a.pdf', 'notes'])).toEqual([
      'a.pdf',
      'A (2).pdf',
      'a (3).pdf',
      'notes',
    ]);
  });

  it('never yields a path or an empty name', () => {
    expect(zipEntryNames(['../x/y.txt', '', '.env'])).toEqual(['.._x_y.txt', 'file', '.env']);
  });

  it('skips a number already taken by a real name', () => {
    expect(zipEntryNames(['a (2).pdf', 'a.pdf', 'a.pdf'])).toEqual([
      'a (2).pdf',
      'a.pdf',
      'a (3).pdf',
    ]);
  });
});

describe('zipFileName', () => {
  it('uses the project code, filename-safe', () => {
    expect(zipFileName('ABC-1')).toBe('ABC-1-files.zip');
    expect(zipFileName('a/b c')).toBe('a_b_c-files.zip');
    expect(zipFileName('///')).toBe('files-files.zip');
  });
});
