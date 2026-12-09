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

  test('list and table rows deactivate and restore in place, keeping the URL (LIT-23 #1)', async ({
    page,
    db,
  }) => {
    const [alice, type] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.type.findFirstOrThrow({ where: { code: 'invoice' } }),
    ]);
    const title = `Row action ${Date.now()}`;
    const rec = await db.record.create({ data: { typeId: type.id, creatorId: alice.id, title } });
    const statusOf = async () =>
      (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).status;
    page.on('dialog', (d) => {
      throw new Error(`unexpected ${d.type()} dialog: ${d.message()}`);
    });

    await loginAs(page, 'alice');
    const listUrl = `/data?q=${encodeURIComponent(title)}&sort=old`;
    await page.goto(listUrl);
    const row = listRow(page, title);
    await row.getByRole('button', { name: /^Deactivate / }).click();
    await expect(row).toHaveCount(0);
    await expect.poll(statusOf).toBe('INACTIVE');
    expect(page.url()).toContain(listUrl);

    // Under "show deleted" the faded row offers Restore, which keeps the row and the URL.
    await page.goto(`${listUrl}&deleted=1`);
    await expect(row).toHaveAttribute('data-deleted', '');
    await row.getByRole('button', { name: /^Restore / }).click();
    await expect(row).not.toHaveAttribute('data-deleted');
    await expect.poll(statusOf).toBe('ACTIVE');
    expect(page.url()).toContain(`${listUrl}&deleted=1`);
    await expect(row.getByRole('button', { name: /^Deactivate / })).toBeVisible();

    // The table view has the same control in its last column.
    const tableUrl = `${listUrl}&deleted=1&view=table`;
    await page.goto(tableUrl);
    const tableRow = page
      .getByTestId('record-list-table')
      .locator('tbody tr')
      .filter({
        has: page.getByRole('button', { name: new RegExp(`^Deactivate .*${title}`) }),
      });
    await tableRow.getByRole('button', { name: /^Deactivate / }).click();
    await expect(tableRow).toHaveCount(0);
    const deletedRow = page
      .getByTestId('record-list-table')
      .locator('tbody tr[data-deleted]')
      .filter({ has: page.getByRole('button', { name: new RegExp(`^Restore .*${title}`) }) });
    await expect(deletedRow).toHaveCount(1);
    await expect.poll(statusOf).toBe('INACTIVE');
    expect(page.url()).toContain(tableUrl);
    await deletedRow.getByRole('button', { name: /^Restore / }).click();
    await expect.poll(statusOf).toBe('ACTIVE');
  });

  test('a stale row is refused in the page and nothing changes', async ({ page, db }) => {
    const [alice, type] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.type.findFirstOrThrow({ where: { code: 'invoice' } }),
    ]);
    const title = `Stale row ${Date.now()}`;
    const rec = await db.record.create({ data: { typeId: type.id, creatorId: alice.id, title } });

    await loginAs(page, 'alice');
    await page.goto(`/data?q=${encodeURIComponent(title)}`);
    const row = listRow(page, title);
    await expect(row).toBeVisible();
    // Someone else edits the record after the list loaded.
    await db.record.update({ where: { id: rec.id }, data: { note: 'edited elsewhere' } });
    await row.getByRole('button', { name: /^Deactivate / }).click();
    await expect(page.getByRole('alert')).toContainText('changed since the list loaded');
    expect((await db.record.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe('ACTIVE');
    await expect(row).toBeVisible();
  });

  test('a reader without write access gets no row actions', async ({ page }) => {
    await loginAs(page, 'bob');
    await page.goto(`/data?q=${encodeURIComponent('Shared invoice')}`);
    const row = listRow(page, 'Shared invoice');
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: /^Deactivate / })).toHaveCount(0);
  });
});
