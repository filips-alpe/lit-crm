import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import RecordFiles from './RecordFiles.svelte';
import type { FileView } from '$lib/files/view';

const file = (over: Partial<FileView> = {}): FileView => ({
  id: 'f1',
  name: 'report.pdf',
  mime: 'application/pdf',
  size: 2048,
  width: null,
  height: null,
  thumbnail: false,
  parentId: 'r1',
  status: 'ACTIVE',
  createdAt: '2026-12-10T10:00:00.000Z',
  version: 'v1',
  primary: false,
  annotations: [],
  ...over,
});

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

const pick = (input: HTMLInputElement, files: File[]) => {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RecordFiles (LIT-31 attachments panel)', () => {
  it('asks to save first when the record has no id, and fetches nothing', async () => {
    const fetchFn = stubFetch(() => jsonRes({ files: [] }));
    render(RecordFiles, {});
    await expect.element(page.getByText(/save the record first/i)).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('lists active files with download links and keeps trashed ones apart', async () => {
    stubFetch(() =>
      jsonRes({
        files: [
          file(),
          file({ id: 'f2', name: 'photo.png', mime: 'image/png', thumbnail: true }),
          file({ id: 'f3', name: 'old.txt', status: 'INACTIVE' }),
        ],
      }),
    );
    render(RecordFiles, { recordId: 'r1' });
    const link = page.getByRole('link', { name: 'report.pdf' });
    await expect.element(link).toHaveAttribute('href', '/files/f1');
    await expect.element(link).toHaveAttribute('download', 'report.pdf');
    await expect.element(page.getByText('2.0 KB').first()).toBeInTheDocument();
    expect(document.querySelector('img[src="/files/f2/thumb"]')).not.toBeNull();
    await expect.element(page.getByText('Trash (1)')).toBeInTheDocument();
    expect(document.querySelector('[data-file="f3"]')?.closest('details')).not.toBeNull();
  });

  it('read-only hides upload, trash and restore', async () => {
    stubFetch(() => jsonRes({ files: [file(), file({ id: 'f3', status: 'INACTIVE' })] }));
    render(RecordFiles, { recordId: 'r1', readOnly: true });
    await expect.element(page.getByRole('link', { name: 'report.pdf' })).toBeInTheDocument();
    expect(document.querySelector('[data-file-input]')).toBeNull();
    expect(document.querySelectorAll('button').length).toBe(0);
  });

  it('uploads several files in one multipart request and lists them', async () => {
    let posted: FormData | null = null;
    stubFetch((url, init) => {
      if (init?.method === 'POST') {
        posted = init.body as FormData;
        return jsonRes(
          { files: [file({ id: 'n1', name: 'a.txt' }), file({ id: 'n2', name: 'b.txt' })] },
          201,
        );
      }
      return jsonRes({ files: [] });
    });
    render(RecordFiles, { recordId: 'r1' });
    await expect.element(page.getByText(/no files yet/i)).toBeInTheDocument();
    const input = document.querySelector('[data-file-input]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.name).toBe('');
    pick(input, [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
    ]);
    await expect.element(page.getByRole('link', { name: 'b.txt' })).toBeInTheDocument();
    expect(posted).not.toBeNull();
    expect((posted as unknown as FormData).getAll('files')).toHaveLength(2);
  });

  it('refuses a disallowed or empty file in the page before sending anything', async () => {
    const fetchFn = stubFetch(() => jsonRes({ files: [] }));
    render(RecordFiles, { recordId: 'r1' });
    await expect.element(page.getByText(/no files yet/i)).toBeInTheDocument();
    const input = document.querySelector('[data-file-input]') as HTMLInputElement;
    pick(input, [
      new File(['<svg/>'], 'x.exe', { type: 'application/x-msdownload' }),
      new File([], 'empty.txt', { type: 'text/plain' }),
    ]);
    await expect.element(page.getByRole('alert')).toHaveTextContent(/x\.exe/);
    await expect.element(page.getByRole('alert')).toHaveTextContent(/empty\.txt is empty/);
    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('trashes with the version guard, then restores', async () => {
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (init?.method === 'DELETE')
        return jsonRes({ file: file({ status: 'INACTIVE', version: 'v2' }) });
      if (init?.method === 'POST') return jsonRes({ file: file({ version: 'v3' }) });
      return jsonRes({ files: [file()] });
    });
    render(RecordFiles, { recordId: 'r1' });
    await page.getByRole('button', { name: 'Move to trash' }).click();
    await expect.element(page.getByText('Trash (1)')).toBeInTheDocument();
    expect(calls).toContain('DELETE /files/f1?version=v1');
    await page.getByText('Trash (1)').click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect.element(page.getByRole('button', { name: 'Move to trash' })).toBeInTheDocument();
    expect(calls).toContain('POST /files/f1/restore?version=v2');
  });

  it('shows a forbidden refusal in the page', async () => {
    stubFetch((url, init) =>
      init?.method === 'DELETE'
        ? jsonRes({ error: 'forbidden' }, 403)
        : jsonRes({ files: [file()] }),
    );
    render(RecordFiles, { recordId: 'r1' });
    await page.getByRole('button', { name: 'Move to trash' }).click();
    await expect.element(page.getByRole('alert')).toHaveTextContent(/may not change the files/);
  });
  it('opens an image in the annotator and marks the primary image', async () => {
    stubFetch(() =>
      jsonRes({
        files: [
          file({
            id: 'i1',
            name: 'a.png',
            mime: 'image/png',
            thumbnail: true,
            width: 8,
            height: 6,
          }),
          file({
            id: 'i2',
            name: 'b.png',
            mime: 'image/png',
            thumbnail: true,
            width: 8,
            height: 6,
            primary: true,
          }),
        ],
      }),
    );
    render(RecordFiles, { recordId: 'r1' });
    await expect.element(page.getByRole('link', { name: 'b.png' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-file-primary]')).toHaveLength(1);
    expect(document.querySelector('[data-file="i2"] [data-file-primary]')).not.toBeNull();
    expect(document.querySelector('[data-file="i2"] [data-file-pin]')).toBeNull();
    await page.getByRole('button', { name: 'Open image a.png' }).click();
    await expect.element(page.getByRole('dialog')).toBeInTheDocument();
  });

  it('pins an image, posting the version, then reloads the list', async () => {
    let pinned: string | null = null;
    let reloads = 0;
    stubFetch((url, init) => {
      if (init?.method === 'POST') {
        pinned = url;
        return jsonRes({ file: file() });
      }
      reloads += 1;
      return jsonRes({
        files: [
          file({
            id: 'i1',
            name: 'a.png',
            mime: 'image/png',
            thumbnail: true,
            width: 8,
            height: 6,
            primary: reloads > 1,
          }),
          file({
            id: 'i2',
            name: 'b.png',
            mime: 'image/png',
            thumbnail: true,
            width: 8,
            height: 6,
          }),
        ],
      });
    });
    render(RecordFiles, { recordId: 'r1' });
    await expect.element(page.getByRole('link', { name: 'b.png' })).toBeInTheDocument();
    await page.getByRole('button', { name: 'Make primary' }).first().click();
    await expect.element(page.getByText('Primary image')).toBeInTheDocument();
    expect(pinned).toBe('/files/i1/primary?version=v1');
  });

  it('read-only shows the primary badge but no pin button', async () => {
    stubFetch(() =>
      jsonRes({
        files: [
          file({
            id: 'i1',
            name: 'a.png',
            mime: 'image/png',
            thumbnail: true,
            width: 8,
            height: 6,
          }),
        ],
      }),
    );
    render(RecordFiles, { recordId: 'r1', readOnly: true });
    await expect.element(page.getByRole('link', { name: 'a.png' })).toBeInTheDocument();
    expect(document.querySelector('[data-file-pin]')).toBeNull();
    expect(document.querySelector('[data-file-primary]')).not.toBeNull();
  });
});
