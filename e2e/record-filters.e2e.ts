import { expect, test, type Page } from './fixtures';
import type { PrismaClient } from '../generated/prisma/client';

// LIT-19 record list search, period presets and field filters, ported from itcrm
// e2e/tests/filters.spec.ts: one case per criterion, an empty result and a combined filter.
// Each test seeds its own rows (two fresh types, a fresh project) tagged with a unique token;
// assertions only look at those rows, so the fixture's other records never matter. The list
// is newest-created first, so the fresh rows are always on the first page.

const DAY = 24 * 60 * 60 * 1000;

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

const layout = {
  fields: [
    { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
    { id: 'note', label: 'Note', kind: 'text', writeTo: 'note' },
    { id: 'date', label: 'Date', kind: 'date', writeTo: 'date' },
    { id: 'sum', label: 'Sum', kind: 'number', writeTo: 'sum' },
    { id: 'hours', label: 'Hours', kind: 'number', writeTo: 'hours' },
    { id: 'total', label: 'Total', kind: 'number', writeTo: 'total' },
  ],
};

/**
 * R1 (type A, alice→bob, today, project P, note "pink peony", 85 / 3 h / 145),
 * R2 (type B, bob, tomorrow, 10 / 1 h / 20), R3 (type A, alice, 40 days ago, created today).
 */
async function seed(db: PrismaClient) {
  const token = `flt${Date.now().toString(36)}${Math.round(Math.random() * 1e6).toString(36)}`;
  const [alice, bob] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { username: 'alice' } }),
    db.user.findUniqueOrThrow({ where: { username: 'bob' } }),
  ]);
  const mkType = (suffix: string) =>
    db.type.create({
      data: {
        code: `${token}-${suffix}`,
        description: 'Filters e2e',
        color: '#555555',
        iconSeed: 'envelope',
        layout,
      },
    });
  const [typeA, typeB] = [await mkType('a'), await mkType('b')];
  const project = await db.project.create({
    data: { code: `${token}-p`, description: 'Filters e2e', creatorId: alice.id },
  });
  const now = Date.now();
  const r1 = await db.record.create({
    data: {
      typeId: typeA.id,
      title: `${token} alpha`,
      note: 'pink peony',
      date: new Date(now),
      sum: 85,
      hours: 3,
      total: 145,
      creatorId: alice.id,
      assigneeId: bob.id,
      projects: { create: { projectId: project.id } },
    },
  });
  const r2 = await db.record.create({
    data: {
      typeId: typeB.id,
      title: `${token} beta`,
      note: 'white tulip',
      date: new Date(now + DAY),
      sum: 10,
      hours: 1,
      total: 20,
      creatorId: bob.id,
    },
  });
  const r3 = await db.record.create({
    data: {
      typeId: typeA.id,
      title: `${token} gamma`,
      note: 'dry leaves',
      date: new Date(now - 40 * DAY),
      creatorId: alice.id,
    },
  });
  return { token, alice, bob, typeA, typeB, project, r1, r2, r3 };
}

type Seed = Awaited<ReturnType<typeof seed>>;
type Row = 'r1' | 'r2' | 'r3';

const openLink = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(`^Open .*${title}$`) });

/** Exactly the listed seeded rows are shown; the others are not. */
async function expectRows(page: Page, s: Seed, shown: Row[]) {
  for (const row of ['r1', 'r2', 'r3'] as const) {
    await expect(openLink(page, s[row].title ?? '')).toHaveCount(shown.includes(row) ? 1 : 0);
  }
}

async function openData(page: Page, query = '') {
  await loginAs(page, 'alice');
  await page.goto(`/data${query}`);
  await page.waitForLoadState('networkidle');
}

/** Open the filter panel, let `fill` set its fields, apply, and wait for the new list. */
async function applyPanel(page: Page, fill: () => Promise<void>) {
  const panel = page.locator('details', { has: page.getByText('Apply filters') });
  if (!(await panel.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await panel.locator('summary').click();
  }
  await fill();
  const before = page.url();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  // Every case here changes the query, so a changed URL means the new list is in.
  await page.waitForURL((url) => url.href !== before);
  await page.waitForLoadState('networkidle');
}

test.describe('record list filters (LIT-19)', () => {
  test('search: every word must match a layout text column, type, project or person', async ({
    page,
    db,
  }) => {
    const s = await seed(db);
    await openData(page);
    const search = page.getByRole('searchbox', { name: 'Search records' });

    // Token plus a note word, in a different case: only R1.
    await search.fill(`${s.token.toUpperCase()} PEONY`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL(/[?&]q=/);
    await expectRows(page, s, ['r1']);

    // Token plus a person (R1's assignee and R2's creator is bob).
    await search.fill(`${s.token} bob`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expectRows(page, s, ['r1', 'r2']);

    // Project code and type code each match as a word.
    await search.fill(s.project.code);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expectRows(page, s, ['r1']);
    await search.fill(s.typeB.code);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expectRows(page, s, ['r2']);
  });

  test('period presets on the record date, and on created with the date-basis toggle', async ({
    page,
    db,
  }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}`);
    await expectRows(page, s, ['r1', 'r2', 'r3']);

    const period = page.getByRole('navigation', { name: 'Period' });
    const basis = page.getByRole('navigation', { name: 'Date basis' });

    await period.getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page).toHaveURL(/period=today/);
    await expectRows(page, s, ['r1']);

    await period.getByRole('link', { name: 'Tomorrow', exact: true }).click();
    await expectRows(page, s, ['r2']);

    await period.getByRole('link', { name: 'Past', exact: true }).click();
    await expectRows(page, s, ['r3']);

    await period.getByRole('link', { name: 'Last 7 days', exact: true }).click();
    await expectRows(page, s, ['r1']);

    // All three were created today, whatever their record date.
    await period.getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page).toHaveURL(/period=today/);
    await basis.getByRole('link', { name: 'Created', exact: true }).click();
    await expect(page).toHaveURL(/period=today.*basis=createdAt|basis=createdAt.*period=today/);
    await expectRows(page, s, ['r1', 'r2', 'r3']);

    await period.getByRole('link', { name: 'All time', exact: true }).click();
    await expect(page).not.toHaveURL(/period=/);
    await expectRows(page, s, ['r1', 'r2', 'r3']);
  });

  test('field filter: record id', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page);
    await applyPanel(page, () => page.getByRole('textbox', { name: 'Record id' }).fill(s.r2.id));
    await expectRows(page, s, ['r2']);
  });

  test('field filter: types (multi)', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page);
    await applyPanel(page, () =>
      page.getByRole('checkbox', { name: s.typeB.code, exact: true }).check(),
    );
    await expectRows(page, s, ['r2']);
    await applyPanel(page, () =>
      page.getByRole('checkbox', { name: s.typeA.code, exact: true }).check(),
    );
    await expect(page).toHaveURL(new RegExp(`type=${s.typeA.id}`));
    await expect(page).toHaveURL(new RegExp(`type=${s.typeB.id}`));
    await expectRows(page, s, ['r1', 'r2', 'r3']);
  });

  test('field filter: project', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page);
    await applyPanel(page, () =>
      page.getByRole('checkbox', { name: s.project.code, exact: true }).check(),
    );
    await expectRows(page, s, ['r1']);
  });

  test('field filter: creator and assignee', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}`);
    await applyPanel(page, async () => {
      await page.getByRole('combobox', { name: 'Creator' }).selectOption(s.bob.id);
    });
    await expectRows(page, s, ['r2']);

    await openData(page, `?q=${s.token}`);
    await applyPanel(page, async () => {
      await page.getByRole('combobox', { name: 'Assignee' }).selectOption(s.bob.id);
    });
    await expectRows(page, s, ['r1']);
  });

  test('field filter: text contains per column', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}`);
    await applyPanel(page, () =>
      page.getByRole('textbox', { name: 'note', exact: true }).fill('TULIP'),
    );
    await expect(page).toHaveURL(/f\.note=TULIP/);
    await expectRows(page, s, ['r2']);
  });

  test('field filters: exact sum, hours range, total range', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}`);
    await applyPanel(page, async () => {
      await page.getByRole('spinbutton', { name: 'Sum from' }).fill('85');
      await page.getByRole('spinbutton', { name: 'Sum to' }).fill('85');
    });
    await expectRows(page, s, ['r1']);

    await openData(page, `?q=${s.token}`);
    await applyPanel(page, () => page.getByRole('spinbutton', { name: 'Hours to' }).fill('2'));
    await expectRows(page, s, ['r2']);

    await openData(page, `?q=${s.token}`);
    await applyPanel(page, async () => {
      await page.getByRole('spinbutton', { name: 'Total from' }).fill('100');
      await page.getByRole('spinbutton', { name: 'Total to' }).fill('200');
    });
    await expectRows(page, s, ['r1']);
  });

  test('empty result shows "No rows."', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page);
    await page.getByRole('searchbox', { name: 'Search records' }).fill(`${s.token} nosuchword`);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expectRows(page, s, []);
    await expect(page.getByText('No rows.')).toBeVisible();
  });

  test('combined filter: search + period + type + assignee, kept across each other', async ({
    page,
    db,
  }) => {
    const s = await seed(db);
    await openData(page);
    await page.getByRole('searchbox', { name: 'Search records' }).fill(s.token);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`q=${s.token}`));
    await page
      .getByRole('navigation', { name: 'Period' })
      .getByRole('link', { name: 'Past', exact: true })
      .click();
    await expectRows(page, s, ['r3']);

    // Panel filters keep the search and period; type A + past leaves R3 only, and adding
    // assignee bob (R1's, not R3's) empties it.
    await applyPanel(page, () =>
      page.getByRole('checkbox', { name: s.typeA.code, exact: true }).check(),
    );
    await expect(page).toHaveURL(/period=past/);
    await expect(page).toHaveURL(new RegExp(`q=${s.token}`));
    await expectRows(page, s, ['r3']);

    await applyPanel(page, async () => {
      await page.getByRole('combobox', { name: 'Assignee' }).selectOption(s.bob.id);
    });
    await expectRows(page, s, []);
    await expect(page.getByText('No rows.')).toBeVisible();
  });
});

test.describe('record list totals, sort, page size and table view (LIT-22)', () => {
  const totals = (page: Page) => page.getByTestId('record-list-totals');

  test('totals cover the filtered set and change when a filter changes', async ({ page, db }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}`);
    await expect(totals(page)).toContainText('Rows: 3');
    await expect(totals(page)).toContainText('€95.00');
    await applyPanel(page, async () => {
      await page.getByRole('spinbutton', { name: 'Sum from' }).fill('85');
      await page.getByRole('spinbutton', { name: 'Sum to' }).fill('85');
    });
    await expect(totals(page)).toContainText('Rows: 1');
    await expect(totals(page)).toContainText('€85.00');
    await expect(totals(page)).not.toContainText('€95.00');
  });

  test('sort by record date or date added, page size and table view live in the URL', async ({
    page,
    db,
  }) => {
    const s = await seed(db);
    await openData(page, `?q=${s.token}&view=table`);
    const table = page.getByTestId('record-list-table');
    await expect(table.getByRole('columnheader', { name: 'Creator' })).toBeVisible();
    const order = () =>
      table
        .getByRole('link', { name: new RegExp(`${s.token}`) })
        .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
    const titles = (labels: string[]) => labels.map((l) => l.split(`${s.token} `)[1]);

    // Default: date added, newest first (seed order r1, r2, r3).
    expect(titles(await order())).toEqual(['gamma', 'beta', 'alpha']);

    await page.getByTestId('sort-by').click();
    await page.waitForURL(/by=date/);
    await page.waitForLoadState('networkidle');
    // The date column (after the LIT-26 selection column and Type) names the sort key.
    await expect(
      table.getByRole('columnheader', { name: 'Date', exact: true }).first(),
    ).toBeVisible();
    // Record date, newest first: r2 (tomorrow), r1 (today), r3 (40 days ago).
    expect(titles(await order())).toEqual(['beta', 'alpha', 'gamma']);

    await page.getByRole('link', { name: 'newest first' }).click();
    await page.waitForURL(/sort=old/);
    await page.waitForLoadState('networkidle');
    expect(titles(await order())).toEqual(['gamma', 'alpha', 'beta']);

    await page.getByTestId('page-size').getByRole('link', { name: '50', exact: true }).click();
    await page.waitForURL(/size=50/);
    await expect(
      page.getByTestId('page-size').getByRole('link', { name: '50', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    expect(new URL(page.url()).searchParams.get('by')).toBe('date');
  });
});
