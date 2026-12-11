import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test as base, expect, type Page } from './fixtures';
import { cloneTemplate, dropDatabase, urlFor, workerDbName } from './support/db';

// LIT-35: import the itcrm dev fixture (`~/projects/itcrm/docker/schema.sql` + `seed.sql`,
// fictional data, never real itcrm data) with the real CLI, then check that the list, a record,
// a project and the calendar show it. The import runs into this spec's own database (a clone of
// the e2e template), so other specs never see the imported rows. Skipped when the itcrm
// checkout is missing (override with ITCRM_FIXTURE_DIR).

const FIXTURE = process.env.ITCRM_FIXTURE_DIR ?? join(homedir(), 'projects/itcrm/docker');
const present = existsSync(join(FIXTURE, 'schema.sql')) && existsSync(join(FIXTURE, 'seed.sql'));

/** Builds the fixture SQLite in a temp dir and runs `bun run import:itcrm` into `dbUrl`. */
function importFixture(dbUrl: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'itcrm-e2e-'));
  try {
    const file = join(dir, 'itcrm.sqlite');
    const sqlite = new DatabaseSync(file);
    sqlite.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
    sqlite.exec(readFileSync(join(FIXTURE, 'seed.sql'), 'utf8'));
    sqlite.close();
    return execFileSync(
      'bun',
      ['scripts/import-itcrm/index.ts', file, '--db', dbUrl, '--admin', 'alice'],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const test = base.extend<object, { workerDbUrl: string }>({
  workerDbUrl: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring here
    async ({}, use, workerInfo) => {
      const name = `${workerDbName(workerInfo.parallelIndex)}_itcrm`;
      await cloneTemplate(name);
      const url = urlFor(name);
      const out = importFixture(url);
      if (!out.includes('Verification')) throw new Error(`itcrm import output:\n${out}`);
      await use(url);
      await dropDatabase(name);
    },
    { scope: 'worker' },
  ],
});

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

const field = (page: Page, label: string) =>
  page.getByRole('textbox', { name: label, exact: true });

// Fixture Data row 1 (IDDoc gala-centerpiece): TextOrder -> title, order SPRING-GALA,
// IDPerson and RemindTo Alice, RemindDate 2024-01-01 12:00 Riga (10:00 UTC, a Monday).
const GALA_TITLE = 'Centerpiece with peonies and roses';

test.describe('itcrm import (LIT-35)', () => {
  test.skip(!present, 'itcrm dev fixture not found');

  test('the list of an imported project shows its records', async ({ page, db }) => {
    const project = await db.project.findUniqueOrThrow({ where: { code: 'SPRING-GALA' } });
    await loginAs(page, 'alice');
    await page.goto(`/data?project=${project.id}`);
    await expect(page.getByText(GALA_TITLE).first()).toBeVisible();
  });

  test('an imported record shows its mapped fields; IDPerson is a plain ownerId', async ({
    page,
    db,
  }) => {
    const gala = await db.record.findFirstOrThrow({ where: { unit: 'gala-centerpiece' } });
    expect(gala.references).toContain(`itcrm:Data:1`);
    await loginAs(page, 'alice');
    await page.goto(`/data/${gala.id}`);
    // The generated itcrm layout labels each field with its itcrm column name.
    await expect(field(page, 'TextOrder')).toHaveValue(GALA_TITLE);
    await expect(field(page, 'PlaceTaken')).toHaveValue('Walk-in cooler');
    await expect(field(page, 'PlaceDone')).toHaveValue('Grand Ballroom, Riverside Hotel');
    await expect(field(page, 'IDDoc')).toHaveValue('gala-centerpiece');

    // John's record (IDPerson 2): ownerId holds John and hides nothing, Alice (admin) reads it.
    const john = await db.user.findUniqueOrThrow({ where: { username: 'john' } });
    const johns = await db.record.findFirstOrThrow({
      where: { unit: 'greenleaf-plant-care-apr' },
    });
    expect(johns.ownerId).toBe(john.id);
    expect((await page.goto(`/data/${johns.id}`))?.status()).toBe(200);
    await expect(field(page, 'PlaceDone')).toHaveValue('Greenleaf Corp, 100 Oak Ave');
  });

  test('an imported project shows its description and its itcrm history', async ({ page, db }) => {
    const project = await db.project.findUniqueOrThrow({ where: { code: 'SPRING-GALA' } });
    await loginAs(page, 'alice');
    await page.goto(`/projects/${project.id}`);
    await expect(page.getByRole('heading', { name: 'SPRING-GALA' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Description' })).toHaveValue('Spring Gala');
    const history = page.locator('[data-testid="record-history"] li');
    await expect(history.first()).toContainText('Spring Gala v2');
  });

  test('the calendar shows an imported reminder on its day', async ({ page, db }) => {
    const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
    await loginAs(page, 'alice');
    await page.goto('/calendar');
    await page.evaluate((id) => {
      localStorage.setItem(
        `lit-crm:calendar:${id}`,
        JSON.stringify({ view: 'timeGridWeek', date: '2024-01-01' }),
      );
    }, alice.id);
    await page.reload();
    await page.waitForLoadState('networkidle');
    const event = page.locator('.fc-event', { hasText: GALA_TITLE });
    await expect(event).toBeVisible();
    await event.click();
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'TextOrder' })).toHaveValue(
      GALA_TITLE,
    );
  });
});
