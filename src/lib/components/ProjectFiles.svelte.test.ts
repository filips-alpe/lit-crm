import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ProjectFiles from './ProjectFiles.svelte';
import type { ProjectFileView } from '$lib/files/view';
import { MAX_ZIP_BYTES } from '$lib/files/zip';

const file = (over: Partial<ProjectFileView> = {}): ProjectFileView => ({
  id: 'f1',
  name: 'plan.pdf',
  mime: 'application/pdf',
  size: 2048,
  width: null,
  height: null,
  thumbnail: false,
  parentId: null,
  status: 'ACTIVE',
  createdAt: '2026-12-10T10:00:00.000Z',
  version: 'v1',
  primary: false,
  annotations: [],
  record: null,
  ...over,
});

const attachment = file({
  id: 'a1',
  name: 'photo.png',
  mime: 'image/png',
  thumbnail: true,
  parentId: 'r1',
  record: { id: 'r1', title: 'Letter to Hall', typeCode: 'LETTER', typeColor: '#336699' },
});

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Call = { url: string; init?: RequestInit };

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return handler(String(input), init);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ProjectFiles (LIT-32 Files tab)', () => {
  it('lists project files and record attachments with the record, its type and a link', async () => {
    const calls = stubFetch(() => jsonRes({ files: [file(), attachment] }));
    render(ProjectFiles, { projectId: 'p1' });
    await expect
      .element(page.getByRole('link', { name: 'plan.pdf' }))
      .toHaveAttribute('href', '/files/f1');
    expect(calls[0].url).toBe('/projects/p1/files?status=all');
    await expect.element(page.getByText('Project file')).toBeInTheDocument();
    const recordLink = page.getByRole('link', { name: /Letter to Hall/ });
    await expect.element(recordLink).toHaveAttribute('href', '/data/r1');
    await expect.element(page.getByText('LETTER').first()).toBeInTheDocument();
    expect(document.querySelector('img[src="/files/a1/thumb"]')).not.toBeNull();
    // An attachment is managed on its record: no rename or trash for it here.
    expect(document.querySelector('[data-file="a1"] [data-file-rename]')).toBeNull();
    expect(document.querySelector('[data-file="f1"] [data-file-rename]')).not.toBeNull();
  });

  it('switches between list and grid views', async () => {
    stubFetch(() => jsonRes({ files: [file(), attachment] }));
    render(ProjectFiles, { projectId: 'p1' });
    await expect.element(page.getByRole('link', { name: 'plan.pdf' })).toBeInTheDocument();
    expect(document.querySelector('[data-files-view="list"]')).not.toBeNull();
    await page.getByRole('button', { name: 'Grid' }).click();
    await expect.poll(() => document.querySelector('[data-files-view="grid"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-files-view="grid"] > li')).toHaveLength(2);
  });

  it('builds the zip link from the selection and disables it when empty', async () => {
    stubFetch(() => jsonRes({ files: [file(), attachment] }));
    render(ProjectFiles, { projectId: 'p1' });
    await expect.element(page.getByRole('button', { name: 'Download zip (0)' })).toBeDisabled();
    await page.getByRole('checkbox', { name: 'Select plan.pdf' }).click();
    await expect
      .element(page.getByRole('link', { name: 'Download zip (1)' }))
      .toHaveAttribute('href', '/projects/p1/files/zip?id=f1');
    await page.getByRole('checkbox', { name: 'Select all' }).click();
    await expect
      .element(page.getByRole('link', { name: 'Download zip (2)' }))
      .toHaveAttribute('href', '/projects/p1/files/zip?id=f1&id=a1');
  });

  it('refuses a selection over the zip cap in the page', async () => {
    stubFetch(() =>
      jsonRes({
        files: [
          file({ size: MAX_ZIP_BYTES / 2 + 1 }),
          file({ id: 'f2', name: 'b.pdf', size: MAX_ZIP_BYTES / 2 + 1 }),
        ],
      }),
    );
    render(ProjectFiles, { projectId: 'p1' });
    await page.getByRole('checkbox', { name: 'Select all' }).click();
    await expect.element(page.getByRole('button', { name: 'Download zip (2)' })).toBeDisabled();
    await expect.element(page.getByText(/too large for one zip/)).toBeInTheDocument();
  });

  it('renames a project file in the page and reports the change', async () => {
    const onchange = vi.fn();
    const calls = stubFetch((url, init) =>
      init?.method === 'PATCH'
        ? jsonRes({ file: file({ name: 'final.pdf', version: 'v2' }) })
        : jsonRes({ files: [file()] }),
    );
    render(ProjectFiles, { projectId: 'p1', onchange });
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByRole('textbox', { name: 'New name for plan.pdf' }).fill('final.pdf');
    await page.getByRole('button', { name: 'Save name' }).click();
    await expect.element(page.getByRole('link', { name: 'final.pdf' })).toBeInTheDocument();
    const patch = calls.find((c) => c.init?.method === 'PATCH');
    expect(patch?.url).toBe('/files/f1');
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ name: 'final.pdf', version: 'v1' });
    expect(onchange).toHaveBeenCalledOnce();
  });

  it('trashes, restores and purges (with an in-page confirm)', async () => {
    const calls = stubFetch((url, init) => {
      if (init?.method === 'DELETE')
        return jsonRes({ file: file({ status: 'INACTIVE', version: 'v2' }) });
      if (url.endsWith('/restore?version=v2')) return jsonRes({ file: file({ version: 'v3' }) });
      if (url.endsWith('/purge')) return jsonRes({ ok: true });
      return jsonRes({ files: [file()] });
    });
    render(ProjectFiles, { projectId: 'p1' });
    await page.getByRole('button', { name: 'Move to trash' }).click();
    await expect.element(page.getByText('Trash (1)')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/files/f1?version=v1' && c.init?.method === 'DELETE')).toBe(
      true,
    );
    await page.getByText('Trash (1)').click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect.element(page.getByRole('button', { name: 'Move to trash' })).toBeInTheDocument();

    await page.getByRole('button', { name: 'Move to trash' }).click();
    await page.getByText('Trash (1)').click();
    await page.getByRole('button', { name: 'Delete for good' }).click();
    await expect.element(page.getByText(/cannot be undone/)).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/purge'))).toBe(false);
    await page.getByRole('button', { name: 'Delete for good' }).last().click();
    await expect.element(page.getByText(/no files in this project/i)).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/files/f1/purge')).toBe(true);
  });

  it('shows a refusal from the server in the page', async () => {
    stubFetch((url, init) =>
      init?.method === 'DELETE'
        ? jsonRes({ error: 'forbidden' }, 403)
        : jsonRes({ files: [file()] }),
    );
    render(ProjectFiles, { projectId: 'p1' });
    await page.getByRole('button', { name: 'Move to trash' }).click();
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('You may not change the files of this project.');
  });

  it('read-only hides upload and file controls but keeps downloads and the zip', async () => {
    stubFetch(() => jsonRes({ files: [file(), file({ id: 'f3', status: 'INACTIVE' })] }));
    render(ProjectFiles, { projectId: 'p1', readOnly: true });
    await expect.element(page.getByRole('link', { name: 'plan.pdf' })).toBeInTheDocument();
    expect(document.querySelector('[data-file-input]')).toBeNull();
    expect(
      document.querySelector('[data-file-rename], [data-file-trash], [data-file-restore]'),
    ).toBe(null);
    expect(document.querySelector('[data-files-zip]')).not.toBeNull();
  });

  it('uploads several files in one request and reloads the list', async () => {
    let posted: FormData | null = null;
    let uploaded = false;
    stubFetch((url, init) => {
      if (init?.method === 'POST') {
        posted = init.body as FormData;
        uploaded = true;
        return jsonRes({ files: [] }, 201);
      }
      return jsonRes({ files: uploaded ? [file({ id: 'n1', name: 'a.txt' })] : [] });
    });
    render(ProjectFiles, { projectId: 'p1' });
    await expect.element(page.getByText(/no files in this project/i)).toBeInTheDocument();
    const input = document.querySelector('[data-file-input]') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File(['a'], 'a.txt', { type: 'text/plain' }));
    dt.items.add(new File(['b'], 'b.txt', { type: 'text/plain' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await expect.element(page.getByRole('link', { name: 'a.txt' })).toBeInTheDocument();
    expect((posted as unknown as FormData).getAll('files')).toHaveLength(2);
  });
});
