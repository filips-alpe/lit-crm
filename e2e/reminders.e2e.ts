import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-28 schedulable types. A type whose layout writes `start` is schedulable. Fixture
// (prisma/seed.ts): alice is the admin, bob is not.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function makeType(db: PrismaClient) {
  return db.type.create({
    data: {
      code: `task-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      description: 'Reminders e2e',
      color: '#555555',
      iconSeed: 'envelope',
      layout: {
        fields: [
          { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
          { id: 'start', label: 'Start', kind: 'datetime', writeTo: 'start' },
          { id: 'end', label: 'End', kind: 'datetime', writeTo: 'end' },
          { id: 'assignee', label: 'Assignee', kind: 'user', writeTo: 'assigneeId' },
        ],
      },
    },
  });
}

async function openNew(page: Page, typeId: string, title: string) {
  await page.goto(`/record?type=${typeId}`);
  // Typing before hydration is reset to the server value, so let the page settle first.
  await page.waitForLoadState('networkidle');
  await page.getByRole('textbox', { name: 'Title' }).fill(title);
}

async function pickAssignee(page: Page, name: string) {
  const assignee = page.getByRole('combobox', { name: 'Assignee' });
  await assignee.click();
  await assignee.fill(name.split(' ')[0]);
  await page.getByRole('option', { name: name }).click();
}

test.describe('schedulable types and reminders (LIT-28)', () => {
  test('a start needs an assignee and an end not before the start; field errors, then it saves', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const title = `sched-${Date.now()}`;
    await loginAs(page, 'alice');

    await openNew(page, type.id, title);
    await page.getByLabel('Start').fill('2030-05-01T10:00');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('An assignee is required when a start is set')).toBeVisible();
    expect(await db.record.count({ where: { title } })).toBe(0);

    await pickAssignee(page, 'Bob Example');
    await page.getByLabel('End', { exact: true }).fill('2030-05-01T09:00');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('The end cannot be before the start')).toBeVisible();
    expect(await db.record.count({ where: { title } })).toBe(0);

    await page.getByLabel('End', { exact: true }).fill('2030-05-01T11:00');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => db.record.count({ where: { title } })).toBe(1);

    const rec = await db.record.findFirstOrThrow({ where: { title } });
    const bob = await db.user.findUniqueOrThrow({ where: { username: 'bob' } });
    expect(rec.assigneeId).toBe(bob.id);
    expect(rec.start?.toISOString()).toBe('2030-05-01T10:00:00.000Z');
    expect(rec.allDay).toBe(false);

    // A future start shows as upcoming on the detail page.
    await page.goto(`/data/${rec.id}`);
    await expect(page.locator('[data-schedule="upcoming"]').first()).toBeVisible();
  });

  test('an overdue record shows overdue; a strip entry filters the list by assignee', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const stamp = Date.now();
    const bobTitle = `overdue-bob-${stamp}`;
    const aliceTitle = `later-alice-${stamp}`;
    await loginAs(page, 'alice');

    await openNew(page, type.id, bobTitle);
    await page.getByLabel('Start').fill('2020-01-01T09:00');
    await pickAssignee(page, 'Bob Example');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => db.record.count({ where: { title: bobTitle } })).toBe(1);

    await openNew(page, type.id, aliceTitle);
    await page.getByLabel('Start').fill('2099-01-01T09:00');
    await pickAssignee(page, 'Alice');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => db.record.count({ where: { title: aliceTitle } })).toBe(1);

    const [bob, alice] = await Promise.all([
      db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
      db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
    ]);

    await page.goto('/data');
    const strip = page.getByRole('navigation', { name: 'Reminders' });
    await expect(strip).toBeVisible();
    // Bob's entry is overdue (colour plus text); alice's is upcoming.
    await expect(
      strip.locator(`a[data-assignee="${bob.id}"] [data-schedule="overdue"]`),
    ).toHaveText(/Overdue/);
    await expect(
      strip.locator(`a[data-assignee="${alice.id}"] [data-schedule="upcoming"]`),
    ).toBeVisible();
    // The overdue record's row carries the badge too.
    await expect(page.locator('[data-schedule="overdue"]').first()).toBeVisible();

    // Selecting Bob filters by assignee and scheduled.
    await strip.locator(`a[data-assignee="${bob.id}"]`).click();
    await expect(page).toHaveURL(/scheduled=1/);
    await expect(page).toHaveURL(new RegExp(`assignee=${bob.id}`));
    await expect(strip.locator(`a[data-assignee="${bob.id}"]`)).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText(bobTitle)).toBeVisible();
    await expect(page.getByText(aliceTitle)).toHaveCount(0);

    // "All" drops the assignee but keeps the scheduled records.
    await strip.locator('a[data-assignee=""]').click();
    await expect(page).not.toHaveURL(/assignee=/);
    await expect(page.getByText(bobTitle)).toBeVisible();
    await expect(page.getByText(aliceTitle)).toBeVisible();
  });
});
