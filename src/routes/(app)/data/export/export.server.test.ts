import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { GET } from './+server';

// LIT-27 `/data/export` under RLS (see makeWorld): alice reads R1 (sum 100) and not her
// admin-only Rh; bob reads R2 and RO (bob created it; its ownerId alice gives her nothing);
// dora reads R2 through a grant that hides amounts.

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.record.create({
    data: { typeId: w.type.id, creatorId: w.bob.id, ownerId: w.alice.id, title: 'RO', sum: 7 },
  });
});
afterEach(() => vi.unstubAllEnvs());

function event(search: string, user: { id: string } | null) {
  return { url: new URL(`/data/export${search}`, 'http://localhost'), locals: { user } } as never;
}

// The body is read after runAs returns, as SvelteKit streams it after the handler.
const exportAs = (uid: string, search: string) =>
  runAs(uid, async () => GET(event(search, { id: uid })));

// `text()` decodes UTF-8 and drops the BOM; the bytes test checks it is there.
const csvLines = async (res: Response) => (await res.text()).split('\r\n').filter(Boolean);

describe('/data/export', () => {
  it('answers 401 signed out and 400 for an unknown format', async () => {
    expect((await GET(event('?format=csv', null))).status).toBe(401);
    const res = await exportAs(w.alice.id, '?format=pdf');
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('Unknown export format');
  });

  it("streams the user's readable records of the list as a CSV attachment", async () => {
    const res = await exportAs(w.alice.id, `?type=${w.type.id}&format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="records-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = new Uint8Array(await res.clone().arrayBuffer());
    expect([...body.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM
    expect(await csvLines(res)).toEqual(['Title,Sum', 'R1,100']);
  });

  it('applies the list filters: the creator sees their record, narrowed by search', async () => {
    expect(await csvLines(await exportAs(w.bob.id, `?type=${w.type.id}&format=csv`))).toHaveLength(
      3,
    );
    const lines = await csvLines(await exportAs(w.bob.id, `?type=${w.type.id}&q=RO&format=csv`));
    expect(lines.slice(1)).toEqual(['RO,7']);
  });

  it('leaves masked amounts empty and says so in the header', async () => {
    const lines = await csvLines(await exportAs(w.dora.id, `?type=${w.type.id}&format=csv`));
    expect(lines).toEqual(['Title,Sum (amounts withheld for 1 records)', 'R2,']);
  });

  it('streams the same rows as XLSX (numbers as numbers, masked cells empty)', async () => {
    const res = await exportAs(w.alice.id, `?type=${w.type.id}&format=xlsx`);
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.arrayBuffer());
    const sheet = book.worksheets[0];
    expect(sheet.getRow(1).values).toEqual([undefined, 'Title', 'Sum']);
    expect(sheet.getRow(2).values).toEqual([undefined, 'R1', 100]);
    expect(sheet.rowCount).toBe(2);

    const masked = new ExcelJS.Workbook();
    await masked.xlsx.load(
      await (await exportAs(w.dora.id, `?type=${w.type.id}&format=xlsx`)).arrayBuffer(),
    );
    expect(masked.worksheets[0].getRow(2).values).toEqual([undefined, 'R2']);
  });
});
