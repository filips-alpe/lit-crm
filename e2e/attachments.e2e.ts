import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-31 attachments. Fixture (prisma/seed.ts): alice is the admin, bob is not. A file has its
// own permissions: reading its parent record gives nothing on the file.

// A valid 1x1 PNG, so the server makes a thumbnail.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function makeType(db: PrismaClient) {
  return db.type.create({
    data: {
      code: `att-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      description: 'Attachments e2e',
      color: '#555555',
      iconSeed: 'envelope',
      layout: {
        fields: [
          { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
          { id: 'files', label: 'Files', kind: 'file', writeTo: 'files' },
        ],
      },
    },
  });
}

test.describe('attachments (LIT-31)', () => {
  test('upload several, download one; a parent-only reader gets 404 for the files', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        title: `att-${Date.now()}`,
        creatorId: alice.id,
        assigneeId: alice.id,
      },
    });

    await loginAs(page, 'alice');
    await page.goto(`/data/${rec.id}`);
    const panel = page.locator('[data-file-field="files"]');
    await expect(panel.getByText('No files yet.')).toBeVisible();

    await panel.locator('[data-file-input]').setInputFiles([
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello attachments') },
      { name: 'dot.png', mimeType: 'image/png', buffer: PNG },
    ]);
    await expect(panel.getByRole('link', { name: 'notes.txt' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'dot.png' })).toBeVisible();
    // The image got a thumbnail, served through the per-request authorised endpoint.
    await expect(panel.locator('img[src$="/thumb"]')).toHaveCount(1);

    const files = await db.record.findMany({
      where: { recordId: rec.id },
      select: { id: true, title: true },
    });
    expect(files.map((f) => f.title).sort()).toEqual(['dot.png', 'notes.txt']);
    const txt = files.find((f) => f.title === 'notes.txt');
    const png = files.find((f) => f.title === 'dot.png');
    if (!txt || !png) throw new Error('files not stored');

    // Download through the page: an attachment with its own name and bytes.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      panel.getByRole('link', { name: 'notes.txt' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('notes.txt');
    const path = await download.path();
    expect((await readFile(path)).toString()).toBe('hello attachments');

    const ok = await page.request.get(`/files/${txt.id}`);
    expect(ok.status()).toBe(200);
    expect(ok.headers()['x-content-type-options']).toBe('nosniff');
    expect(ok.headers()['content-disposition']).toMatch(/^attachment/);

    // bob cannot read alice's record: its files and thumbnails are 404, not 403.
    await loginAs(page, 'bob');
    for (const url of [`/files/${txt.id}`, `/files/${png.id}/thumb`, `/data/${rec.id}/files`]) {
      expect((await page.request.get(url)).status(), url).toBe(404);
    }
    expect((await page.request.delete(`/files/${txt.id}`)).status()).toBe(404);

    // A READ grant on the parent lets bob open the record, not its files.
    await db.grant.create({ data: { userId: bob.id, recordId: rec.id, level: 'READ' } });
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(200);
    const listed = await page.request.get(`/data/${rec.id}/files`);
    expect(listed.status()).toBe(200);
    expect(((await listed.json()) as { files: unknown[] }).files).toEqual([]);
    for (const url of [`/files/${txt.id}`, `/files/${png.id}/thumb`]) {
      expect((await page.request.get(url)).status(), url).toBe(404);
    }

    // A READ grant on the file itself is what opens it.
    await db.grant.create({ data: { userId: bob.id, recordId: txt.id, level: 'READ' } });
    expect((await page.request.get(`/files/${txt.id}`)).status()).toBe(200);
    expect((await page.request.get(`/files/${png.id}/thumb`)).status()).toBe(404);
  });
});
