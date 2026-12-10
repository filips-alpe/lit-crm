import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-30 calendar (itcrm task-day-view / task-week-view parity). Fixture (prisma/seed.ts):
// alice is the admin, bob is not. A type whose layout writes `start` is schedulable.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

async function makeType(db: PrismaClient) {
  return db.type.create({
    data: {
      code: `cal-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      description: 'Calendar e2e',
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

/** Opens /calendar on the week of 2030-05-06 (a Monday), as the user last left it. */
async function openWeek(page: Page, userId: string, query = '') {
  await page.goto(`/calendar${query}`);
  await page.evaluate((id) => {
    localStorage.setItem(
      `lit-crm:calendar:${id}`,
      JSON.stringify({ view: 'timeGridWeek', date: '2030-05-06' }),
    );
  }, userId);
  await page.reload();
  await page.waitForLoadState('networkidle');
}

test.describe('calendar (LIT-30)', () => {
  test('week view shows the user’s event; a drag reschedules it; a click opens the record', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    const title = `plant-${Date.now()}`;
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        title,
        assigneeId: alice.id,
        start: new Date('2030-05-06T09:00:00Z'),
        end: new Date('2030-05-06T10:00:00Z'),
        allDay: false,
      },
    });
    await loginAs(page, 'alice');
    await openWeek(page, alice.id);

    const event = page.locator('.fc-event', { hasText: title });
    await expect(event).toBeVisible();
    // Monday is the first day column.
    await expect(page.locator('.fc-col-header-cell').first()).toContainText(/Mon/);

    await event.scrollIntoViewIfNeeded();
    const box = await event.boundingBox();
    // `.fc-timegrid-col` also matches the time-axis column, so take Monday explicitly.
    const grid = await page.locator('td.fc-timegrid-col[data-date="2030-05-06"]').boundingBox();
    if (!box || !grid) throw new Error('no layout');
    // One day column to the right: Monday 6 -> Tuesday 7, same time.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + grid.width / 2, box.y + box.height / 2, {
      steps: 6,
    });
    await page.mouse.move(box.x + box.width / 2 + grid.width, box.y + box.height / 2, {
      steps: 6,
    });
    await page.mouse.up();

    await expect
      .poll(async () =>
        (await db.record.findUniqueOrThrow({ where: { id: rec.id } })).start?.toISOString(),
      )
      .toBe('2030-05-07T09:00:00.000Z');
    // The save went through the normal path: history records it.
    const [{ n }] = await db.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*) AS n FROM lit_history WHERE "entityId" = ${rec.id} AND action = 'UPDATE'::"HistoryAction"`;
    expect(Number(n)).toBeGreaterThan(0);

    await page.locator('.fc-event', { hasText: title }).click();
    await expect(page).toHaveURL(new RegExp(`/data/${rec.id}`));
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('a record the viewer can only read is shown but not draggable', async ({ page, db }) => {
    const type = await makeType(db);
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    const bob = await db.user.findUniqueOrThrow({ where: { username: 'bob' } });
    const title = `locked-${Date.now()}`;
    const rec = await db.record.create({
      data: {
        typeId: type.id,
        title,
        assigneeId: alice.id,
        start: new Date('2030-05-06T09:00:00Z'),
        allDay: false,
      },
    });
    await db.grant.create({
      data: { userId: bob.id, recordId: rec.id, level: 'READ', hideAmounts: false },
    });
    await loginAs(page, 'bob');
    await openWeek(page, bob.id, '?assignee=all');

    const event = page.locator('.fc-event', { hasText: title });
    await expect(event).toBeVisible();
    await expect(event).not.toHaveClass(/fc-event-draggable/);
  });

  test('the day view opens, and a new record can be started with its start filled in', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    await loginAs(page, 'alice');
    await page.goto('/calendar');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'day', exact: true }).click();
    await expect(page.locator('.fc-timeGridDay-view')).toBeVisible();

    await page.goto(
      `/record?type=${type.id}&start=${encodeURIComponent('2030-05-06T14:00:00.000Z')}`,
    );
    await page.waitForLoadState('networkidle');
    await expect(page.getByLabel('Start')).toHaveValue('2030-05-06T14:00');
    expect(alice.id).toBeTruthy();
  });

  test('clicking an empty week slot offers a schedulable type and opens a new record with that start', async ({
    page,
    db,
  }) => {
    const type = await makeType(db);
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    await loginAs(page, 'alice');
    await openWeek(page, alice.id);

    // Monday 2030-05-06, the 14:00 row: an empty slot (no event there).
    const col = await page.locator('.fc-timegrid-col[data-date="2030-05-06"]').boundingBox();
    const lane = page.locator('.fc-timegrid-slot-lane[data-time="14:00:00"]');
    await lane.scrollIntoViewIfNeeded();
    const row = await lane.boundingBox();
    if (!col || !row) throw new Error('calendar grid not rendered');
    await page.mouse.click(col.x + col.width / 2, row.y + row.height / 2);

    // Several schedulable types -> an in-page picker; exactly one -> straight to the form.
    const picker = page
      .getByRole('group')
      .filter({ has: page.getByRole('button', { name: type.code }) });
    await expect(picker.or(page.getByLabel('Start'))).toBeVisible();
    if (await picker.isVisible()) {
      await picker.getByRole('button', { name: type.code }).click();
    }
    await expect(page).toHaveURL(new RegExp(`/record\\?.*type=${type.id}`));
    await expect(page).toHaveURL(/start=2030-05-06/);
    await page.waitForLoadState('networkidle');
    await expect(page.getByLabel('Start')).toHaveValue(/^2030-05-06T\d\d:00/);
  });
});
