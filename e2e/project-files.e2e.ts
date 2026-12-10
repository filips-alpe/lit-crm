import { unzipSync } from 'fflate';
import { expect, test, type Page } from './fixtures';

// LIT-32 project files. Fixture (prisma/seed.ts): alice is the admin, bob is not. A record owned
// by alice (LIT-25 owner rule) is invisible to bob, and so are its attachments.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('project files (LIT-32)', () => {
  test('upload, rename, trash/restore, zip; attachments listed with their record; owned record hidden from bob', async ({
    page,
    db,
  }) => {
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    const bob = await db.user.findUniqueOrThrow({ where: { username: 'bob' } });
    const note = await db.type.findFirstOrThrow({ where: { code: 'note' } });
    const token = `pf-${Date.now()}`;
    const project = await db.project.create({ data: { code: token, creatorId: alice.id } });
    await db.grant.create({ data: { userId: bob.id, projectId: project.id, level: 'READ' } });
    const open = await db.record.create({
      data: { typeId: note.id, title: `${token} open`, creatorId: alice.id },
    });
    const owned = await db.record.create({
      data: { typeId: note.id, title: `${token} owned`, creatorId: alice.id, ownerId: alice.id },
    });
    await db.projectRecord.createMany({
      data: [
        { projectId: project.id, recordId: open.id },
        { projectId: project.id, recordId: owned.id },
      ],
    });

    await loginAs(page, 'alice');
    // attachments of the two records, through the endpoint
    for (const [rec, name] of [
      [open, 'open-attachment.txt'],
      [owned, 'owned-attachment.txt'],
    ] as const) {
      const res = await page.request.post(`/data/${rec.id}/files`, {
        headers: { origin: new URL(page.url()).origin },
        multipart: { files: { name, mimeType: 'text/plain', buffer: Buffer.from(`body ${name}`) } },
      });
      expect(res.status(), name).toBe(201);
    }

    await page.goto(`/projects/${project.id}?tab=files`);
    const panel = page.locator('#project-panel-files');
    await expect(panel.getByRole('link', { name: 'open-attachment.txt' })).toBeVisible();

    // upload several project files
    await panel.locator('[data-file-input]').setInputFiles([
      { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('the plan') },
      { name: 'budget.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
    ]);
    await expect(panel.getByRole('link', { name: 'plan.txt' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'budget.csv' })).toBeVisible();

    // the attachment shows its record, with a link to it
    const attachment = panel.locator('[data-file]', { hasText: 'open-attachment.txt' });
    await expect(attachment.locator('[data-file-record]')).toHaveAttribute(
      'href',
      `/data/${open.id}`,
    );
    // attachments are managed on their record
    await expect(attachment.locator('[data-file-rename]')).toHaveCount(0);

    // rename a project file
    const plan = panel.locator('[data-file]', { hasText: 'plan.txt' });
    await plan.locator('[data-file-rename]').click();
    await plan.locator('[data-file-rename-input]').fill('plan-v2.txt');
    await plan.locator('[data-file-rename-input]').press('Enter');
    await expect(panel.getByRole('link', { name: 'plan-v2.txt' })).toBeVisible();
    await expect
      .poll(async () => (await db.record.findFirst({ where: { title: 'plan-v2.txt' } }))?.status)
      .toBe('ACTIVE');

    // trash and restore
    const budget = panel.locator('[data-file]', { hasText: 'budget.csv' });
    await budget.locator('[data-file-trash]').click();
    const trash = panel.locator('[data-files-trash]');
    await expect(trash).toBeVisible();
    await trash.locator('summary').click();
    const trashed = trash.locator('[data-file]', { hasText: 'budget.csv' });
    await expect(trashed).toHaveAttribute('data-file-status', 'INACTIVE');
    await trashed.locator('[data-file-restore]').click();
    await expect(
      panel.locator('[data-files-view] [data-file]', { hasText: 'budget.csv' }),
    ).toBeVisible();

    // zip of the selection: a real zip with the entries
    await panel.locator('[data-files-select-all]').check();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      panel.locator('a[data-files-zip]').click(),
    ]);
    const zipPath = await download.path();
    const { readFile } = await import('node:fs/promises');
    const entries = unzipSync(new Uint8Array(await readFile(zipPath)));
    const names = Object.keys(entries).sort();
    // alice is an admin: she reads the owned record's attachment too
    expect(names).toEqual([
      'budget.csv',
      'open-attachment.txt',
      'owned-attachment.txt',
      'plan-v2.txt',
    ]);
    expect(Buffer.from(entries['plan-v2.txt']).toString()).toBe('the plan');
    expect(Buffer.from(entries['open-attachment.txt']).toString()).toBe('body open-attachment.txt');

    // the project history shows the file rows
    await expect(page.getByText('plan-v2.txt').first()).toBeVisible();

    // bob (READ on the project) never sees the attachment of the record he cannot read
    await loginAs(page, 'bob');
    const list = await page.request.get(`/projects/${project.id}/files?status=all`);
    expect(list.status()).toBe(200);
    const body = JSON.stringify(await list.json());
    expect(body).not.toContain('owned-attachment.txt');
    await page.goto(`/projects/${project.id}?tab=files`);
    await expect(page.locator('#project-panel-files')).toBeVisible();
    await expect(page.getByText('owned-attachment.txt')).toHaveCount(0);
  });
});
