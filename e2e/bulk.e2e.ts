import { expect, test, type Page } from './fixtures';

// LIT-26 bulk actions on /data. Fixture: type "invoice" holds "Alice private invoice",
// "Shared invoice" and "Open invoice"; alice (admin) reads and writes all three.
async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('bulk actions (LIT-26)', () => {
  test('alice appends to a field on two selected rows, then duplicates them', async ({
    page,
    db,
  }) => {
    const invoice = await db.type.findFirstOrThrow({ where: { code: 'invoice' } });
    // the worker database is shared with later specs (export.e2e.ts reads these invoices), so
    // the seeded titles are put back and the duplicates removed afterwards
    const seeded = await db.record.findMany({
      where: { typeId: invoice.id },
      select: { id: true, title: true },
    });
    try {
      await loginAs(page, 'alice');
      await page.goto(`/data?type=${invoice.id}`);
      await page.waitForLoadState('networkidle');

      const boxes = page.locator('input[type="checkbox"]:not([name]):visible');
      await boxes.nth(0).check();
      await boxes.nth(1).check();
      const bar = page.getByTestId('selection-bar');
      await expect(bar.getByRole('status').first()).toHaveText('2 selected');

      await bar.getByLabel('Mode').selectOption('append');
      await bar.getByLabel('Value').fill(' (bulk)');
      await bar.getByRole('button', { name: 'Apply' }).click();
      await expect(bar.getByTestId('bulk-result')).toContainText('2 done, 0 failed');
      await expect
        .poll(() => db.record.count({ where: { title: { endsWith: ' (bulk)' } } }))
        .toBe(2);

      const before = await db.record.count({ where: { typeId: invoice.id } });
      await bar.getByRole('button', { name: 'Duplicate' }).click();
      await expect(bar.getByTestId('bulk-result')).toContainText('2 done, 0 failed');
      expect(await db.record.count({ where: { typeId: invoice.id } })).toBe(before + 2);
    } finally {
      await db.record.deleteMany({
        where: { typeId: invoice.id, id: { notIn: seeded.map((r) => r.id) } },
      });
      for (const r of seeded)
        await db.record.update({ where: { id: r.id }, data: { title: r.title } });
    }
  });
});
