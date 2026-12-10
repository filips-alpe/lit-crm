import { describe, expect, it } from 'vitest';
import {
  MAX_FILE_BYTES,
  MAX_FILENAME_BYTES,
  MAX_FILES_PER_UPLOAD,
  checkUpload,
  contentDisposition,
  downloadHeaders,
  isAllowedMime,
  isInlineSafeMime,
  isThumbnailableMime,
  normalizeMime,
  sanitizeFilename,
} from './limits';

describe('mime allow-list', () => {
  it('accepts images, pdf, office, text and zip', () => {
    for (const type of [
      'image/png',
      'image/jpeg',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'text/plain',
      'text/csv',
      'application/zip',
    ]) {
      expect(isAllowedMime(type), type).toBe(true);
    }
  });

  it('refuses html, scripts, executables and unknown types', () => {
    for (const type of [
      'text/html',
      'application/xhtml+xml',
      'text/javascript',
      'application/javascript',
      'application/x-msdownload',
      'application/octet-stream',
      '',
      null,
    ]) {
      expect(isAllowedMime(type), String(type)).toBe(false);
    }
  });

  it('normalises case and parameters', () => {
    expect(normalizeMime(' Image/PNG ; charset=binary')).toBe('image/png');
    expect(isAllowedMime('TEXT/PLAIN; charset=utf-8')).toBe(true);
  });

  it('never shows SVG, PDF or HTML inline; raster images may be', () => {
    expect(isInlineSafeMime('image/png')).toBe(true);
    expect(isInlineSafeMime('image/svg+xml')).toBe(false);
    expect(isInlineSafeMime('application/pdf')).toBe(false);
    expect(isInlineSafeMime('text/html')).toBe(false);
  });

  it('thumbnails raster images only', () => {
    expect(isThumbnailableMime('image/jpeg')).toBe(true);
    expect(isThumbnailableMime('image/svg+xml')).toBe(false);
    expect(isThumbnailableMime('application/pdf')).toBe(false);
  });
});

describe('checkUpload', () => {
  const ok = { name: 'a.png', size: 10, type: 'image/png' };

  it('accepts files within the limits', () => {
    expect(checkUpload([ok, { ...ok, size: MAX_FILE_BYTES }])).toEqual([]);
  });

  it('refuses more than the per-upload count before looking at files', () => {
    const many = Array.from({ length: MAX_FILES_PER_UPLOAD + 1 }, () => ok);
    expect(checkUpload(many)).toEqual([{ reason: 'too_many', max: MAX_FILES_PER_UPLOAD }]);
  });

  it('reports each empty, oversized or disallowed file', () => {
    expect(
      checkUpload([
        ok,
        { name: 'empty.txt', size: 0, type: 'text/plain' },
        { name: 'big.pdf', size: MAX_FILE_BYTES + 1, type: 'application/pdf' },
        { name: 'x.html', size: 5, type: 'text/html' },
      ]),
    ).toEqual([
      { reason: 'empty', name: 'empty.txt' },
      { reason: 'too_large', name: 'big.pdf', max: MAX_FILE_BYTES },
      { reason: 'type', name: 'x.html', type: 'text/html' },
    ]);
  });
});

describe('sanitizeFilename', () => {
  it('keeps an ordinary name', () => {
    expect(sanitizeFilename('Līgums 2026.pdf')).toBe('Līgums 2026.pdf');
  });

  it('drops directories, either slash', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\Users\\me\\report.docx')).toBe('report.docx');
  });

  it('replaces control, reserved and bidi-override characters', () => {
    expect(sanitizeFilename('a<b>c:d"e|f?g*h\u0000.txt')).toBe('a_b_c_d_e_f_g_h_.txt');
    expect(sanitizeFilename('invoice\u202Efdp.exe')).toBe('invoice_fdp.exe');
  });

  it('trims dots and spaces, collapses whitespace', () => {
    expect(sanitizeFilename('  ..hidden  name.txt.. ')).toBe('hidden name.txt');
  });

  it('falls back to "file" for an empty or all-unsafe name', () => {
    expect(sanitizeFilename('')).toBe('file');
    expect(sanitizeFilename('...')).toBe('file');
    expect(sanitizeFilename('dir/')).toBe('file');
    expect(sanitizeFilename('???')).toBe('file');
  });

  it('normalises to NFC', () => {
    expect(sanitizeFilename('e\u0301.txt')).toBe('\u00e9.txt');
  });

  it('truncates to the byte limit keeping the extension', () => {
    const long = 'ā'.repeat(300) + '.pdf';
    const out = sanitizeFilename(long);
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(MAX_FILENAME_BYTES);
    expect(out.endsWith('.pdf')).toBe(true);
    expect(out.startsWith('āā')).toBe(true);
  });
});

describe('download headers', () => {
  it('is an attachment with an ASCII fallback and an RFC 5987 name', () => {
    expect(contentDisposition('Līgums "1".pdf', 'application/pdf')).toBe(
      `attachment; filename="L_gums _1_.pdf"; filename*=UTF-8''L%C4%ABgums%20_1_.pdf`,
    );
  });

  it('is inline only when asked and safe', () => {
    expect(contentDisposition('a.png', 'image/png', true)).toMatch(/^inline;/);
    expect(contentDisposition('a.svg', 'image/svg+xml', true)).toMatch(/^attachment;/);
    expect(contentDisposition('a.png', 'image/png')).toMatch(/^attachment;/);
  });

  it('cannot break out of the header with a crafted name', () => {
    const header = contentDisposition('x";\r\nSet-Cookie: a=b.txt', 'text/plain');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.split('"').length).toBe(3);
  });

  it('carries nosniff and a sandbox CSP, and never echoes a disallowed type', () => {
    const headers = downloadHeaders('page.html', 'text/html', true);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Content-Security-Policy']).toContain('sandbox');
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['Content-Disposition']).toMatch(/^attachment;/);
  });
});
