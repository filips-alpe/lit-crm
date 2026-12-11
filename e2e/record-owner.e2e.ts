import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-25 owner field and required project. `ownerId` is a plain field (decision-2): it gives
// no access and takes none away. Fixture (prisma/seed.ts): alice is the admin, bob is not;
// project `demo` exists. Each test makes its own type with a user field writing `ownerId`, a
// text field writing `footNote`, and the given project rule.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function makeType(db: PrismaClient, projects: 'required' | 'exactlyOne' | undefined) {
  return db.type.create({
    data: {
      code: `owned-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      description: 'Owner e2e',
      color: '#555555',
      iconSeed: 'envelope',
      layout: {
        fields: [
          { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
          { id: 'owner', label: 'Owner', kind: 'user', writeTo: 'ownerId' },
          { id: 'foot', label: 'Foot note', kind: 'text', writeTo: 'footNote' },
        ],
        ...(projects ? { projects } : {}),
      },
    },
  });
}

const openLink = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(`^Open .*${title}$`) });

test.describe('record owner field (LIT-25)', () => {
  test('admin sets the owner to bob: she keeps the record, bob gets nothing from it', async ({
    page,
    db,
  }) => {
    const type = await makeType(db, undefined);
    const title = `owner-field-${Date.now()}`;

    await loginAs(page, 'alice');
    await page.goto(`/record?type=${type.id}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('textbox', { name: 'Title' }).fill(title);
    await page.getByRole('textbox', { name: 'Foot note' }).fill('a quiet foot note');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => db.record.count({ where: { title } })).toBe(1);
    const rec = await db.record.findFirstOrThrow({ where: { title } });
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);

    // alice names bob the owner on the record page and keeps the record.
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    const owner = page.getByRole('combobox', { name: 'Owner' });
    await owner.click();
    await owner.fill('Bob');
    await page.getByRole('option', { name: 'Bob Example' }).click();
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(rec.id)),
      page.getByRole('button', { name: 'Save', exact: true }).click(),
    ]);
    await expect
      .poll(async () => (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).ownerId)
      .toBe(bob.id);
    const saved = await db.record.findUniqueOrThrow({ where: { id: rec.id } });
    expect(saved.creatorId).toBe(alice.id);
    expect(saved.footNote).toBe('a quiet foot note');

    // The admin creator still sees the row and the page; history resolves ownerId to the user.
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(1);
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(200);
    await expect(page.getByTestId('record-history')).toContainText('Bob Example');
    await expect(page.getByTestId('record-history')).not.toContainText(bob.id);

    // Being named owner gives bob nothing.
    await loginAs(page, 'bob');
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(0);
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(404);

    // A write grant does, like for any record.
    await db.grant.create({ data: { userId: bob.id, recordId: rec.id, level: 'WRITE' } });
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(1);
    await page.goto(`/data/${rec.id}`);
    // Typing before hydration is reset to the server value, so let the page settle first.
    await page.waitForLoadState('networkidle');
    const foot = page.getByRole('textbox', { name: 'Foot note' });
    await expect(foot).toHaveValue('a quiet foot note');
    await foot.fill('edited by bob');
    await expect(foot).toHaveValue('edited by bob');
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(rec.id)),
      page.getByRole('button', { name: 'Save', exact: true }).click(),
    ]);
    await expect
      .poll(async () => (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).footNote)
      .toBe('edited by bob');
  });

  test('a record whose ownerId is bob stays visible to the admin, its creator and project readers', async ({
    page,
    db,
  }) => {
    const type = await makeType(db, undefined);
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    const title = `owned-${Date.now()}`;
    // A fresh project (alice creator, bob assignee) whose only link is the record.
    const project = await db.project.create({
      data: { code: title, color: '#2e6f7e', creatorId: alice.id, assigneeId: bob.id },
    });
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        creatorId: alice.id,
        assigneeId: alice.id,
        ownerId: bob.id,
        title,
        projects: { create: { projectId: project.id } },
      },
    });
    const projectRow = () => page.getByTestId('project-row').filter({ hasText: title });

    // Nobody loses it to the owner field: alice and bob (via the project) both see it.
    for (const who of ['alice', 'bob']) {
      await loginAs(page, who);
      await page.goto('/data');
      await expect(openLink(page, title), who).toHaveCount(1);
      expect((await page.goto(`/data/${rec.id}`))?.status(), who).toBe(200);
      await page.goto('/projects');
      await expect(projectRow(), who).toContainText('1 records');
    }
  });

  test('required project: the form refuses a record without one, then saves with demo', async ({
    page,
    db,
  }) => {
    const type = await makeType(db, 'required');
    const title = `needs-project-${Date.now()}`;

    await loginAs(page, 'alice');
    await page.goto(`/record?type=${type.id}`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('group', { name: /Projects/ })).toContainText('*');
    await page.getByRole('textbox', { name: 'Title' }).fill(title);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Choose at least one project' }),
    ).toBeVisible();
    expect(await db.record.count({ where: { title } })).toBe(0);

    await page.getByRole('button', { name: 'demo', exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(() =>
        db.record.count({ where: { title, projects: { some: { project: { code: 'demo' } } } } }),
      )
      .toBe(1);
  });
});
