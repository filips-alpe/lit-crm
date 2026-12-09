import { expect, test, type Page } from './fixtures';

// LIT-20 in a real browser: /projects list, create and edit (duplicate code is a field
// error), one-click deactivate/restore, purge from INACTIVE behind an in-page confirm (blocked
// while records are linked), and a restricted user. Fixture (prisma/seed.ts): alice is the
// admin; bob is the assignee of project "demo", which links the three notes.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

const projectRow = (page: Page, code: string) =>
  page.getByTestId('project-row').filter({ hasText: code });

const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

test.describe('projects', () => {
  test('create, edit, a duplicate code is a field error, history shows the change', async ({
    page,
  }) => {
    await loginAs(page, 'alice');
    await page.goto('/projects');
    await page.getByRole('link', { name: 'New project' }).click();
    await expect(page).toHaveURL(/\/projects\/new$/);

    const code = unique('e2e-proj');
    const form = page.locator('#ProjectForm');
    await form.locator('input[name="code"]').fill(code);
    await form.locator('textarea[name="description"]').fill('Made by e2e');
    await form.locator('select[name="assigneeId"]').selectOption({ label: 'Bob Example (bob)' });
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/projects\/(?!new)[^/]+$/);
    await expect(page.getByRole('heading', { name: code })).toBeVisible();

    // Edit: a code that already exists ("demo") is refused on the code field.
    await form.locator('input[name="code"]').fill('demo');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#project-code-error')).toHaveText('Code demo is already taken');
    await expect(form.locator('input[name="code"]')).toHaveAttribute('aria-invalid', 'true');

    // A valid edit saves and lands in the history panel.
    const renamed = `${code}-x`;
    await form.locator('input[name="code"]').fill(renamed);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved');
    await page.reload();
    await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
    await expect(page.getByTestId('record-history')).toContainText(renamed);

    // The list shows it with creator, assignee and record count; the code filter finds it.
    await page.goto(`/projects?code=${encodeURIComponent(renamed)}`);
    const row = projectRow(page, renamed);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Creator: Alice Example');
    await expect(row).toContainText('Assignee: Bob Example');
    await expect(row).toContainText('0 records');
    await expect(projectRow(page, 'demo')).toHaveCount(0);
  });

  test('deactivate and restore are one click each in the list', async ({ page, db }) => {
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    const code = unique('e2e-status');
    const project = await db.project.create({ data: { code, creatorId: alice.id } });

    await loginAs(page, 'alice');
    await page.goto(`/projects?code=${encodeURIComponent(code)}`);
    const row = projectRow(page, code);
    await expect(row).toContainText('Active');

    await row.getByRole('button', { name: `Deactivate ${code}` }).click();
    await expect(row).toContainText('Inactive');
    await expect
      .poll(async () => (await db.project.findUnique({ where: { id: project.id } }))?.status)
      .toBe('INACTIVE');

    await row.getByRole('button', { name: `Restore ${code}` }).click();
    await expect(row).toContainText('Active');
    await expect
      .poll(async () => (await db.project.findUnique({ where: { id: project.id } }))?.status)
      .toBe('ACTIVE');
  });

  test('purge only from inactive, behind an in-page confirm; linked records block it', async ({
    page,
    db,
  }) => {
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    const note = await db.type.findFirstOrThrow({ where: { code: 'note' } });
    const code = unique('e2e-purge');
    const project = await db.project.create({ data: { code, creatorId: alice.id } });
    const record = await db.record.create({
      data: { typeId: note.id, creatorId: alice.id, title: `Linked to ${code}` },
    });
    await db.projectRecord.create({ data: { projectId: project.id, recordId: record.id } });

    await loginAs(page, 'alice');
    await page.goto(`/projects/${project.id}`);
    // ACTIVE: no purge, only deactivate.
    await expect(page.getByRole('button', { name: 'Delete permanently' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByRole('heading', { name: code })).toContainText('Inactive');

    // The first click only opens the in-page confirm; Cancel closes it.
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    const confirm = page.getByRole('group');
    await expect(confirm).toContainText(`Project ${code} will be deleted permanently.`);
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('group')).toHaveCount(0);

    // Linked: refused with the count, the project stays.
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await page.getByRole('group').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page.getByRole('alert')).toHaveText('1 records are still linked to this project.');
    expect(await db.project.findUnique({ where: { id: project.id } })).not.toBeNull();

    // Unlinked: purge removes it and returns to the list.
    await db.projectRecord.deleteMany({ where: { projectId: project.id } });
    await page.reload();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await page.getByRole('group').getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(projectRow(page, code)).toHaveCount(0);
    expect(await db.project.findUnique({ where: { id: project.id } })).toBeNull();
  });

  test('a restricted user sees only readable projects, read-only without write, 403 on a forged write', async ({
    page,
    db,
    serverUrl,
  }) => {
    const [alice, bob] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
    ]);
    const hiddenCode = unique('e2e-hidden');
    const readCode = unique('e2e-read');
    const hidden = await db.project.create({ data: { code: hiddenCode, creatorId: alice.id } });
    const readable = await db.project.create({ data: { code: readCode, creatorId: alice.id } });
    await db.grant.create({ data: { userId: bob.id, projectId: readable.id, level: 'READ' } });

    await loginAs(page, 'bob');
    await page.goto('/projects');
    // "demo": bob is the assignee, so he may write it.
    await expect(
      projectRow(page, 'demo').getByRole('button', { name: 'Deactivate demo' }),
    ).toBeVisible();
    // Read through a grant: listed, but no status button.
    const readRow = projectRow(page, readCode);
    await expect(readRow).toHaveCount(1);
    await expect(readRow.getByRole('button')).toHaveCount(0);
    // No grant: not listed, and its page is a 404.
    await expect(projectRow(page, hiddenCode)).toHaveCount(0);
    expect((await page.goto(`/projects/${hidden.id}`))?.status()).toBe(404);

    // The readable project's page is read-only: no form, no status or purge buttons.
    await page.goto(`/projects/${readable.id}`);
    await expect(page.getByTestId('project-read-only')).toBeVisible();
    await expect(page.locator('#ProjectForm')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);

    // A write posted anyway (a plain HTML form post) is refused with 403, not a 500, and
    // changes nothing. Accept: text/html, or SvelteKit answers with its JSON action envelope.
    const res = await page.request.post(`/projects/${readable.id}?/deactivate`, {
      headers: { origin: serverUrl, accept: 'text/html' },
      form: {},
    });
    expect(res.status()).toBe(403);
    expect(await res.text()).toContain('You may not change this project.');
    expect((await db.project.findUniqueOrThrow({ where: { id: readable.id } })).status).toBe(
      'ACTIVE',
    );
  });
});
