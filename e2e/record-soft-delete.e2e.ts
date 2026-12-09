import { expect, test, type Page } from './fixtures';

// LIT-23 in a real browser: Delete deactivates, the list hides the record until
// "show deleted", the detail page offers Restore and Purge, and Purge (behind an
// in-page confirm) removes the record and its project links. Alice is the admin.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

const banner = (page: Page) => page.getByTestId('record-deleted-banner');
const history = (page: Page) => page.getByTestId('record-history');
const listRow = (page: Page, title: string) =>
  page.locator('div.cursor-pointer').filter({ hasText: title });

test.describe('record soft delete', () => {
  test('delete deactivates, show deleted lists it faded, restore brings it back', async ({
    page,
    db,
  }) => {
    const [alice, type] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.type.findFirstOrThrow({ where: { code: 'invoice' } }),
    ]);
    const title = `Soft delete ${Date.now()}`;
    const rec = await db.record.create({
      data: { typeId: type.id, creatorId: alice.id, title },
    });

    await loginAs(page, 'alice');
    await page.goto('/data');
    await expect(listRow(page, title)).toBeVisible();

    // Delete on an ACTIVE record deactivates (no browser dialog) and returns to the list.
    await page.goto(`/data/${rec.id}`);
    await expect(banner(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete record' }).click();
    await expect(page).toHaveURL(/\/data(\?.*)?$/);
    await expect
      .poll(async () => (await db.record.findUnique({ where: { id: rec.id } }))?.status)
      .toBe('INACTIVE');

    // Hidden by default, shown faded with "show deleted".
    await expect(listRow(page, title)).toHaveCount(0);
    await page.getByRole('link', { name: 'show deleted' }).click();
    await expect(page).toHaveURL(/deleted=1/);
    const row = listRow(page, title);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-deleted', '');
    await expect(row).toHaveClass(/opacity-60/);

    // The detail page says it is deleted; history labels the change.
    await page.goto(`/data/${rec.id}`);
    await expect(banner(page)).toContainText('This record is deleted.');
    await expect(page.getByRole('button', { name: 'Delete record' })).toHaveCount(0);
    await expect(history(page)).toContainText('deleted the record');

    await banner(page).getByRole('button', { name: 'Restore' }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(history(page)).toContainText('restored the record');
    expect((await db.record.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe('ACTIVE');

    await page.goto('/data');
    await expect(listRow(page, title)).toBeVisible();
    await expect(listRow(page, title)).not.toHaveAttribute('data-deleted');
  });

  test('purge asks in the page, can be cancelled, then removes the record and its links', async ({
    page,
    db,
  }) => {
    const [alice, type, project] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.type.findFirstOrThrow({ where: { code: 'invoice' } }),
      db.project.findFirstOrThrow(),
    ]);
    const title = `Purge me ${Date.now()}`;
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        creatorId: alice.id,
        title,
        projects: { create: { projectId: project.id } },
      },
    });

    // No browser dialog may appear anywhere on this path.
    page.on('dialog', (d) => {
      throw new Error(`unexpected ${d.type()} dialog: ${d.message()}`);
    });

    await loginAs(page, 'alice');
    await page.goto(`/data/${rec.id}`);
    // Purge is not offered for an ACTIVE record.
    await expect(page.getByRole('button', { name: 'Purge' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete record' }).click();
    await expect(page).toHaveURL(/\/data(\?.*)?$/);

    await page.goto(`/data/${rec.id}`);
    await banner(page).getByRole('button', { name: 'Purge' }).click();
    await expect(banner(page).getByRole('button', { name: 'Yes, purge' })).toBeVisible();
    await banner(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(banner(page).getByRole('button', { name: 'Yes, purge' })).toHaveCount(0);
    expect(await db.record.findUnique({ where: { id: rec.id } })).not.toBeNull();

    await banner(page).getByRole('button', { name: 'Purge' }).click();
    await banner(page).getByRole('button', { name: 'Yes, purge' }).click();
    await expect(page).toHaveURL(/\/data(\?.*)?$/);
    await expect.poll(() => db.record.findUnique({ where: { id: rec.id } })).toBeNull();
    expect(await db.projectRecord.count({ where: { recordId: rec.id } })).toBe(0);

    await page.goto('/data?deleted=1');
    await expect(listRow(page, title)).toHaveCount(0);
  });
});
