import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-21 saved filters: save the current /data filters under a name, apply one from the picker
// (the URL stays the source of truth), rename, delete/restore on /filters, and a second user
// cannot see a private filter. Fixture (prisma/seed.ts): alice is the admin, bob is not, so
// alice saves the private filter and bob is the one who must not see it. Each test seeds its
// own token-tagged records and names its filters with the token.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function seed(db: PrismaClient) {
  const token = `sf${Date.now().toString(36)}${Math.round(Math.random() * 1e6).toString(36)}`;
  const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
  const type = await db.type.create({
    data: {
      code: `${token}-t`,
      description: 'Saved filters e2e',
      color: '#555555',
      iconSeed: 'envelope',
      layout: { fields: [{ id: 'title', label: 'Title', kind: 'text', writeTo: 'title' }] },
    },
  });
  const mk = (word: string) =>
    db.record.create({ data: { typeId: type.id, title: `${token} ${word}`, creatorId: alice.id } });
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  return { token, alpha, beta };
}

const openLink = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(`^Open .*${title}$`) });

const filterRow = (page: Page, name: string) =>
  page.getByTestId('saved-filter-row').filter({ hasText: name });

/** Save the filters of the current /data URL under `name`. */
async function saveCurrent(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Filter name' }).fill(name);
  await page.getByRole('button', { name: 'Save filters' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `Saved filter “${name}”.` }),
  ).toBeVisible();
}

/** Open the picker; a client-side navigation keeps it open, so only click a closed one. */
async function openPicker(page: Page) {
  const picker = page.locator('details', {
    has: page.locator('summary', { hasText: 'Saved filters' }),
  });
  if (!(await picker.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await picker.locator('summary').click();
  }
  return page.getByRole('list', { name: 'Saved filters' });
}

test.describe('saved filters (LIT-21)', () => {
  test('save, apply from the picker, rename, delete and restore', async ({ page, db }) => {
    const s = await seed(db);
    const name = `${s.token} alpha only`;

    // Save: a search that matches alpha only.
    await loginAs(page, 'alice');
    await page.goto(`/data?q=${encodeURIComponent(`${s.token} alpha`)}`);
    await page.waitForLoadState('networkidle');
    await expect(openLink(page, s.alpha.title ?? '')).toHaveCount(1);
    await expect(openLink(page, s.beta.title ?? '')).toHaveCount(0);
    await saveCurrent(page, name);

    // Apply: from the unfiltered list, the picker puts the saved query back in the URL.
    await page.goto('/data');
    await page.waitForLoadState('networkidle');
    await expect(openLink(page, s.beta.title ?? '')).toHaveCount(1);
    await (await openPicker(page)).getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]q=${s.token}`));
    await expect(openLink(page, s.alpha.title ?? '')).toHaveCount(1);
    await expect(openLink(page, s.beta.title ?? '')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    await expect((await openPicker(page)).getByRole('link', { name })).toHaveAttribute(
      'aria-current',
      'true',
    );

    // /filters lists it with a readable summary and an Apply link.
    await page.goto('/filters');
    await page.waitForLoadState('networkidle');
    const row = filterRow(page, name);
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId('saved-filter-summary')).toContainText(`${s.token} alpha`);

    // Rename (edit).
    const renamed = `${s.token} renamed`;
    await row.getByRole('textbox', { name: `Rename ${name}` }).fill(renamed);
    await row.getByRole('button', { name: 'Rename' }).click();
    await expect(filterRow(page, renamed)).toHaveCount(1);
    await expect(filterRow(page, name)).toHaveCount(0);

    // Apply from /filters lands on the filtered list.
    await filterRow(page, renamed).getByRole('link', { name: 'Apply' }).click();
    await expect(page).toHaveURL(new RegExp(`/data\\?.*q=${s.token}`));
    await expect(openLink(page, s.beta.title ?? '')).toHaveCount(0);

    // Delete: gone from the list and the picker, shown in the deleted view.
    await page.goto('/filters');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: `Delete ${renamed}` }).click();
    await expect(filterRow(page, renamed)).toHaveCount(0);
    await page.goto('/data');
    await page.waitForLoadState('networkidle');
    await expect((await openPicker(page)).getByRole('link', { name: renamed })).toHaveCount(0);

    await page.goto('/filters?deleted=1');
    await page.waitForLoadState('networkidle');
    await expect(filterRow(page, renamed)).toContainText('Deleted');

    // Restore: back in the list and usable.
    await page.getByRole('button', { name: `Restore ${renamed}` }).click();
    await expect(filterRow(page, renamed).getByRole('link', { name: 'Apply' })).toBeVisible();
    await page.goto('/filters');
    await page.waitForLoadState('networkidle');
    await expect(filterRow(page, renamed)).toHaveCount(1);
  });

  test('a second user cannot see a private filter', async ({ page, db }) => {
    const s = await seed(db);
    const name = `${s.token} private`;

    await loginAs(page, 'alice');
    await page.goto(`/data?q=${s.token}`);
    await page.waitForLoadState('networkidle');
    await saveCurrent(page, name);
    await page.goto('/filters');
    await expect(filterRow(page, name)).toHaveCount(1);

    await loginAs(page, 'bob');
    await page.goto('/filters');
    await page.waitForLoadState('networkidle');
    await expect(filterRow(page, name)).toHaveCount(0);
    await page.goto('/filters?deleted=1');
    await expect(filterRow(page, name)).toHaveCount(0);
    await page.goto('/data');
    await page.waitForLoadState('networkidle');
    await expect((await openPicker(page)).getByRole('link', { name })).toHaveCount(0);
  });
});
