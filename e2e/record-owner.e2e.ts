import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-25 owner and required project. Fixture (prisma/seed.ts): alice is the admin, bob is
// not; project `demo` exists. Each test makes its own type with a user field writing
// `ownerId`, a text field writing `footNote`, and the given project rule.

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

test.describe('record owner (LIT-25)', () => {
  test('admin hands a new record to bob: notice, admin loses it, bob owns and edits it', async ({
    page,
    db,
  }) => {
    const type = await makeType(db, undefined);
    const title = `handoff-${Date.now()}`;

    await loginAs(page, 'alice');
    await page.goto(`/record?type=${type.id}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('textbox', { name: 'Title' }).fill(title);
    await page.getByRole('textbox', { name: 'Foot note' }).fill('a quiet foot note');
    const owner = page.getByRole('combobox', { name: 'Owner' });
    await owner.click();
    await owner.fill('Bob');
    await page.getByRole('option', { name: 'Bob Example' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    // Saved even though alice can no longer see it, and told who has it.
    await expect(page).toHaveURL(/\/data\?handedTo=/);
    await expect(page.getByText('Saved and handed to Bob Example.')).toBeVisible();

    const rec = await db.record.findFirstOrThrow({ where: { title } });
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    expect(rec.ownerId).toBe(bob.id);
    expect(rec.creatorId).toBe(alice.id);
    expect(rec.footNote).toBe('a quiet foot note');

    // The admin creator sees neither the row nor the page.
    await expect(openLink(page, title)).toHaveCount(0);
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(404);

    // Bob, the owner, sees it in the list, opens it, and edits it.
    await loginAs(page, 'bob');
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(1);
    await page.goto(`/data/${rec.id}`);
    // Typing before hydration is reset to the server value, so let the page settle first.
    await page.waitForLoadState('networkidle');
    const foot = page.getByRole('textbox', { name: 'Foot note' });
    await expect(foot).toHaveValue('a quiet foot note');
    // History resolves ownerId to the user, not a raw id.
    await expect(page.getByTestId('record-history')).toContainText('Bob Example');
    await expect(page.getByTestId('record-history')).not.toContainText(bob.id);

    await foot.fill('edited by the owner');
    await expect(foot).toHaveValue('edited by the owner');
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(rec.id)),
      page.getByRole('button', { name: 'Save', exact: true }).click(),
    ]);
    await expect
      .poll(async () => (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).footNote)
      .toBe('edited by the owner');
  });

  test('a record owned by bob is hidden from the admin, its creator and an assignee', async ({
    page,
    db,
  }) => {
    const type = await makeType(db, undefined);
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    const title = `owned-${Date.now()}`;
    // A fresh project (alice creator, bob assignee) whose only link is the owned record.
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

    await loginAs(page, 'alice');
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(0);
    expect((await page.goto(`/data/${rec.id}`))?.status()).toBe(404);
    // Project record counts leave the owned record out for everyone but the owner.
    await page.goto('/projects');
    await expect(projectRow()).toContainText('0 records');

    await loginAs(page, 'bob');
    await page.goto('/data');
    await expect(openLink(page, title)).toHaveCount(1);
    await page.goto('/projects');
    await expect(projectRow()).toContainText('1 records');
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
