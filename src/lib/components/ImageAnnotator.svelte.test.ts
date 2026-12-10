import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ImageAnnotator from './ImageAnnotator.svelte';
import type { FileView } from '$lib/files/view';

const note = (id: string, message: string, x = 0.1) => ({
  id,
  x,
  y: 0.2,
  width: 0.3,
  height: 0.4,
  message,
  authorId: 'u1',
  authorName: 'Alice',
  createdAt: '2026-12-10T10:00:00.000Z',
});

const image = (over: Partial<FileView> = {}): FileView => ({
  id: 'f1',
  name: 'photo.png',
  mime: 'image/png',
  size: 2048,
  width: 800,
  height: 600,
  thumbnail: true,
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

const field = (label: RegExp) => page.getByLabelText(label);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ImageAnnotator (LIT-33)', () => {
  it('lists annotations as text with author and draws a rectangle for each', async () => {
    render(ImageAnnotator, {
      file: image({ annotations: [note('a1', 'Scratch on the lid'), note('a2', 'Dent', 0.5)] }),
      onclose: () => {},
    });
    await expect.element(page.getByText('Scratch on the lid')).toBeInTheDocument();
    await expect.element(page.getByText('Dent')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-annotation-rect]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-annotation-list] li')).toHaveLength(2);
    await expect.element(page.getByText(/Alice/).first()).toBeInTheDocument();
  });

  it('is read-only for readers: no edit, delete or add controls', async () => {
    const fetchFn = stubFetch(() => jsonRes({}));
    render(ImageAnnotator, {
      file: image({ annotations: [note('a1', 'Scratch')] }),
      readOnly: true,
      onclose: () => {},
    });
    await expect.element(page.getByText('Scratch')).toBeInTheDocument();
    expect(page.getByRole('button', { name: /^Edit/ }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: /^Delete/ }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: /Add annotation/ }).elements()).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('adds an annotation from the keyboard form, posting fractions and the version', async () => {
    let sent: { url: string; init?: RequestInit } | null = null;
    stubFetch((url, init) => {
      sent = { url, init };
      return jsonRes({ file: image({ version: 'v2', annotations: [note('n1', 'Crack')] }) }, 201);
    });
    render(ImageAnnotator, { file: image(), onclose: () => {} });
    await page.getByRole('button', { name: 'Add annotation' }).click();
    await field(/^Left/).fill('10');
    await field(/^Top/).fill('20');
    await field(/^Width/).fill('30');
    await field(/^Height/).fill('40');
    await field(/^Label/).fill('Crack');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.element(page.getByText('Crack').first()).toBeInTheDocument();
    const s = sent as unknown as { url: string; init: RequestInit };
    expect(s.url).toBe('/files/f1/annotations');
    expect(s.init.method).toBe('POST');
    expect(JSON.parse(String(s.init.body))).toEqual({
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.4,
      message: 'Crack',
      version: 'v1',
    });
    expect(document.querySelector('[data-annotation-form]')).toBeNull();
  });

  it('deletes an annotation', async () => {
    let sent: RequestInit | undefined;
    stubFetch((_url, init) => {
      sent = init;
      return jsonRes({ file: image({ version: 'v2' }) });
    });
    render(ImageAnnotator, {
      file: image({ annotations: [note('a1', 'Scratch')] }),
      onclose: () => {},
    });
    await page.getByRole('button', { name: 'Delete 1' }).click();
    await expect.element(page.getByText('No annotations yet.')).toBeInTheDocument();
    expect(sent?.method).toBe('DELETE');
    expect(JSON.parse(String(sent?.body))).toEqual({ id: 'a1', version: 'v1' });
  });

  it('shows the server refusal for a bad rectangle (400) and keeps the form open', async () => {
    stubFetch(() => jsonRes({ error: 'invalid' }, 400));
    render(ImageAnnotator, { file: image(), onclose: () => {} });
    await page.getByRole('button', { name: 'Add annotation' }).click();
    await field(/^Label/).fill('Edge');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.element(page.getByText(/must lie inside the image/i)).toBeInTheDocument();
    expect(document.querySelector('[data-annotation-form]')).not.toBeNull();
  });

  it('refuses an empty label in the page without calling the server', async () => {
    const fetchFn = stubFetch(() => jsonRes({}));
    render(ImageAnnotator, { file: image(), onclose: () => {} });
    await page.getByRole('button', { name: 'Add annotation' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.element(page.getByText(/must not be empty/i)).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('Escape closes the form first, then the lightbox', async () => {
    const onclose = vi.fn();
    render(ImageAnnotator, { file: image(), onclose });
    await page.getByRole('button', { name: 'Add annotation' }).click();
    await field(/^Label/).fill('x');
    await field(/^Label/)
      .element()
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('[data-annotation-form]')).toBeNull();
    expect(onclose).not.toHaveBeenCalled();
    document
      .querySelector('[data-image-annotator]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onclose).toHaveBeenCalledOnce();
  });
});
