import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-33 images (primary thumbnail, annotations). Built on the LIT-31 attachments panel.
// Fixture (prisma/seed.ts): alice is the admin, bob is not. A file has its own permissions:
// reading its parent record gives nothing on the file.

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

test.describe('images (LIT-33)', () => {
  test('pin an image, see it in the list, annotate from the keyboard form; bob gets 404', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    const title = `img-${Date.now()}`;
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        title,
        creatorId: alice.id,
        assigneeId: alice.id,
      },
    });

    await loginAs(page, 'alice');
    await page.goto(`/data/${rec.id}`);
    const panel = page.locator('[data-file-field="files"]');
    await panel.locator('[data-file-input]').setInputFiles([
      { name: 'first.png', mimeType: 'image/png', buffer: PNG },
      { name: 'second.png', mimeType: 'image/png', buffer: PNG },
    ]);
    await expect(panel.getByRole('link', { name: 'second.png' })).toBeVisible();
    const files = await db.record.findMany({
      where: { recordId: rec.id },
      select: { id: true, title: true },
    });
    const second = files.find((f) => f.title === 'second.png');
    const first = files.find((f) => f.title === 'first.png');
    if (!first || !second) throw new Error('files not stored');

    // Pin the second image: the badge moves to it and the list row shows its thumbnail.
    await panel.locator(`[data-file="${second.id}"] [data-file-pin]`).click();
    await expect(panel.locator(`[data-file="${second.id}"] [data-file-primary]`)).toBeVisible();
    await expect(panel.locator('[data-file-primary]')).toHaveCount(1);

    await page.goto(`/data?q=${encodeURIComponent(title)}`);
    await expect(page.locator(`img[data-primary-thumb="${second.id}"]`).first()).toBeVisible();

    // Annotate through the lightbox's keyboard form (no pointer drawing needed).
    await page.goto(`/data/${rec.id}`);
    await panel.locator(`[data-file="${second.id}"] [data-file-open]`).click();
    const box = page.locator('[data-image-annotator]');
    await expect(box).toBeVisible();
    await box.getByRole('button', { name: 'Add annotation' }).click();
    await box.getByLabel('Label').fill('Chip on the corner');
    await box.getByRole('button', { name: 'Save' }).click();
    await expect(
      box.locator('[data-annotation-list]').getByText('Chip on the corner'),
    ).toBeVisible();
    await expect(box.locator('[data-annotation-rect]')).toHaveCount(1);

    const stored = await db.record.findUniqueOrThrow({ where: { id: second.id } });
    expect(JSON.parse(stored.text ?? '{}').annotations).toHaveLength(1);

    // Delete it again.
    await box.getByRole('button', { name: 'Delete 1' }).click();
    await expect(box.getByText('No annotations yet.')).toBeVisible();
    await expect(box.locator('[data-annotation-rect]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);

    // bob reads the record (a READ grant on it) but not its files: the annotation and pin
    // endpoints are 404.
    await db.grant.create({ data: { userId: bob.id, recordId: rec.id, level: 'READ' } });
    await loginAs(page, 'bob');
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(200);
    const note = { x: 0.1, y: 0.1, width: 0.2, height: 0.2, message: 'nope' };
    expect(
      (await page.request.post(`/files/${second.id}/annotations`, { data: note })).status(),
    ).toBe(404);
    expect((await page.request.post(`/files/${first.id}/primary`)).status()).toBe(404);
  });
});
