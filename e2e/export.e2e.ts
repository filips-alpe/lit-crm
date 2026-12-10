import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { expect, test, type Page } from './fixtures';

// LIT-27 export of the /data list. Fixture (prisma/seed.ts): type "invoice" (Title, Amount)
// holds "Alice private invoice" (250), "Shared invoice" (99.5) and "Open invoice" (10).
// alice is the admin and reads all three; bob reads "Shared invoice" through a grant that
// hides amounts and "Open invoice" through one that shows them.

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.locator(`button[name="username"][value="${username}"]`).click();
  await expect(page).toHaveURL(/\/$/);
}

/** RFC 4180 rows of a CSV body (BOM stripped, `,` delimiter as in the en locale). */
function parseCsv(body: string): string[][] {
  const text = body.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** Downloads one format from the Export menu of the current /data page. */
async function download(page: Page, label: 'CSV (.csv)' | 'Excel (.xlsx)') {
  // A download leaves the <details> menu open; clicking its summary again would close it.
  const menu = page.locator('details', { has: page.locator('summary', { hasText: 'Export' }) });
  if ((await menu.getAttribute('open')) === null) await menu.locator('summary').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: label }).click(),
  ]);
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: await readFile(path) };
}

/** Titles of the list rows in display order (the open link's name ends "· <title>"). */
async function listTitles(page: Page) {
  const names = await page
    .getByRole('link', { name: /^Open .+ · / })
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
  return names.map((n) => n.slice(n.lastIndexOf(' · ') + 3));
}

test.describe('export the filtered list (LIT-27)', () => {
  test('alice downloads CSV and XLSX of the invoice list: layout columns, list order', async ({
    page,
    db,
  }) => {
    const invoice = await db.type.findFirstOrThrow({ where: { code: 'invoice' } });
    await loginAs(page, 'alice');
    await page.goto(`/data?type=${invoice.id}`);
    await page.waitForLoadState('networkidle');
    const titles = await listTitles(page);
    expect([...titles].sort()).toEqual(['Alice private invoice', 'Open invoice', 'Shared invoice']);

    const csv = await download(page, 'CSV (.csv)');
    expect(csv.name).toMatch(/^records-\d{4}-\d{2}-\d{2}\.csv$/);
    expect([...csv.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const amounts: Record<string, string> = {
      'Alice private invoice': '250',
      'Shared invoice': '99.5',
      'Open invoice': '10',
    };
    expect(parseCsv(csv.bytes.toString('utf8'))).toEqual([
      ['Title', 'Amount'],
      ...titles.map((t) => [t, amounts[t]]),
    ]);

    const xlsx = await download(page, 'Excel (.xlsx)');
    expect(xlsx.name).toMatch(/^records-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.bytes);
    const sheet = book.worksheets[0];
    expect(sheet.rowCount).toBe(titles.length + 1);
    expect(sheet.getRow(1).values).toEqual([undefined, 'Title', 'Amount']);
    titles.forEach((t, i) => {
      expect(sheet.getRow(i + 2).values).toEqual([undefined, t, Number(amounts[t])]);
    });
  });

  test("bob's export equals his list, with the hidden amount left empty", async ({ page, db }) => {
    const invoice = await db.type.findFirstOrThrow({ where: { code: 'invoice' } });
    await loginAs(page, 'bob');

    // Mixed list: the common columns plus type, creator, assignee, projects, created.
    await page.goto('/data');
    await page.waitForLoadState('networkidle');
    const mixed = await listTitles(page);
    expect(mixed.length).toBeGreaterThan(2);
    const rows = parseCsv((await download(page, 'CSV (.csv)')).bytes.toString('utf8'));
    const [header, ...body] = rows;
    expect(header.slice(-5)).toEqual(['Type', 'Creator', 'Assignee', 'Projects', 'Created']);
    const titleAt = header.indexOf('Title');
    expect(titleAt).toBeGreaterThanOrEqual(0);
    expect(body.map((r) => r[titleAt])).toEqual(mixed);
    expect(body.map((r) => r[titleAt])).not.toContain('Alice private invoice');
    expect(body.map((r) => r[titleAt])).not.toContain('Hidden note');
    for (const r of body) expect(r[header.indexOf('Created')]).toMatch(/^\d{4}-\d{2}-\d{2}/);

    // Invoices only: the grant that hides amounts leaves that cell empty, and says so.
    await page.goto(`/data?type=${invoice.id}`);
    await page.waitForLoadState('networkidle');
    const titles = await listTitles(page);
    expect([...titles].sort()).toEqual(['Open invoice', 'Shared invoice']);
    const csv = parseCsv((await download(page, 'CSV (.csv)')).bytes.toString('utf8'));
    const amounts: Record<string, string> = { 'Shared invoice': '', 'Open invoice': '10' };
    expect(csv).toEqual([
      ['Title', 'Amount (amounts withheld for 1 records)'],
      ...titles.map((t) => [t, amounts[t]]),
    ]);

    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await download(page, 'Excel (.xlsx)')).bytes);
    const sheet = book.worksheets[0];
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Title',
      'Amount (amounts withheld for 1 records)',
    ]);
    titles.forEach((t, i) => {
      const expected = t === 'Open invoice' ? [undefined, t, 10] : [undefined, t];
      expect(sheet.getRow(i + 2).values).toEqual(expected);
    });
  });
});
