import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-29 record templates. Fixture (prisma/seed.ts): alice is the admin, project "demo" exists.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function makeType(db: PrismaClient) {
  return db.type.create({
    data: {
      code: `tpl-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      description: 'Templates e2e',
      color: '#555555',
      iconSeed: 'envelope',
      layout: {
        fields: [
          { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
          { id: 'note', label: 'Note', kind: 'text', writeTo: 'note', required: true },
        ],
      },
    },
  });
}

const openLink = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(`^Open .*${title}$`) });

test.describe('record templates (LIT-29)', () => {
  test('save as template with a required field empty, hidden from the default list, shown under the type filter, create from it', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const [alice, demo, templateType] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.project.findFirstOrThrow({ where: { code: 'demo' } }),
      db.type.findFirstOrThrow({ where: { code: 'record-template' } }),
    ]);
    const stamp = Date.now();
    const title = `tpl-source-${stamp}`;
    const label = `tpl-label-${stamp}`;
    // The required "Note" is left empty on purpose: a template skips required-field checks.
    const source = await db.record.create({
      data: {
        typeId: type.id,
        title,
        creatorId: alice.id,
        projects: { create: { projectId: demo.id } },
      },
    });

    await loginAs(page, 'alice');
    await page.goto(`/data/${source.id}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Save as template' }).click();
    await page.getByLabel('Template name').fill(label);
    await page.getByTestId('save-as-template').getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Template saved' })).toBeVisible();

    const template = await db.record.findFirstOrThrow({
      where: { typeId: templateType.id, title: label },
    });
    expect(template.creatorId).toBe(alice.id);

    // Not in the default list ...
    await page.goto(`/data?q=${encodeURIComponent(label)}`);
    await page.waitForLoadState('networkidle');
    await expect(openLink(page, label)).toHaveCount(0);
    // ... but the record-template type filter shows it.
    await page.goto(`/data?type=${templateType.id}&q=${encodeURIComponent(label)}`);
    await page.waitForLoadState('networkidle');
    await expect(openLink(page, label)).toHaveCount(1);

    // The new-record form for the target type offers it and prefills title and project.
    await page.goto(`/record?type=${type.id}`);
    await page.waitForLoadState('networkidle');
    await page.getByTestId('template-picker').selectOption({ label });
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(title);
    await expect(page.getByRole('button', { name: 'demo', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.getByRole('textbox', { name: 'Note' }).fill('filled in');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(() =>
        db.record.count({
          where: {
            typeId: type.id,
            title,
            note: 'filled in',
            id: { not: source.id },
            projects: { some: { projectId: demo.id } },
          },
        }),
      )
      .toBe(1);
  });
});
