import type { Browser, Page } from '@playwright/test';
import type { PrismaClient } from '../generated/prisma/client';
import { expect, test } from './fixtures';

// Two people edit the same record in two browsers (alice, the admin, and bob with a
// WRITE grant). Both load the page at the same version; alice saves first.

async function openAs(browser: Browser, baseURL: string, username: string, id: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto(`/data/${id}`);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  return page;
}

async function makeRecord(db: PrismaClient, title: string) {
  const [alice, bob, type] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
    db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    db.type.findFirstOrThrow({ where: { code: 'invoice' } }),
  ]);
  const rec = await db.record.create({
    data: { typeId: type.id, creatorId: alice.id, title, sum: 10 },
  });
  await db.grant.create({
    data: { userId: bob.id, recordId: rec.id, level: 'WRITE', hideAmounts: false },
  });
  return rec;
}

const title = (page: Page) => page.locator('input').first();
const amount = (page: Page) => page.locator('input[type=number]');
const conflictScreen = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'Someone else changed this record' });

async function save(page: Page) {
  const done = page.waitForResponse((r) => r.url().includes('?/save'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await done;
}

test.describe('concurrent edits in two browsers', () => {
  test('same field: the second saver gets the conflict screen and keeps theirs', async ({
    browser,
    db,
    serverUrl,
  }) => {
    const rec = await makeRecord(db, 'Conflict base');
    const alice = await openAs(browser, serverUrl, 'alice', rec.id);
    const bob = await openAs(browser, serverUrl, 'bob', rec.id);

    await title(alice).fill('Conflict alice');
    await save(alice);
    await expect(conflictScreen(alice)).toHaveCount(0);

    await title(bob).fill('Conflict bob');
    await save(bob);
    const screen = conflictScreen(bob);
    await expect(screen).toBeVisible();
    await expect(screen).toContainText('Conflict alice');
    await expect(screen).toContainText('Conflict bob');
    // "Yours" is preselected; save it.
    await expect(screen.getByRole('radio', { name: /Yours/ })).toBeChecked();
    const resaved = bob.waitForResponse((r) => r.url().includes('?/save'));
    await screen.getByRole('button', { name: 'Save with these choices' }).click();
    await resaved;
    await expect(conflictScreen(bob)).toHaveCount(0);

    await expect
      .poll(async () => (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).title)
      .toBe('Conflict bob');
    await bob.reload();
    await expect(title(bob)).toHaveValue('Conflict bob');

    await alice.context().close();
    await bob.context().close();
  });

  test('different fields: both saves land without a conflict screen', async ({
    browser,
    db,
    serverUrl,
  }) => {
    const rec = await makeRecord(db, 'Merge base');
    const alice = await openAs(browser, serverUrl, 'alice', rec.id);
    const bob = await openAs(browser, serverUrl, 'bob', rec.id);

    await title(alice).fill('Merge alice');
    await save(alice);

    await amount(bob).fill('42');
    await save(bob);
    await expect(conflictScreen(bob)).toHaveCount(0);

    await expect
      .poll(async () => {
        const row = await db.record.findUniqueOrThrow({ where: { id: rec.id } });
        return `${row.title}|${Number(row.sum)}`;
      })
      .toBe('Merge alice|42');

    await alice.context().close();
    await bob.context().close();
  });
});
