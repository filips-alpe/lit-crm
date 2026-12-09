import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { GET } from './+server';

// LIT-27: above the row cap (lowered to 1 here) the export is refused before streaming.
vi.mock('$lib/records/export/limits', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/records/export/limits')>()),
  EXPORT_ROW_CAP: 1,
}));

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

describe('/data/export row cap', () => {
  it('answers 413 with a clear message when the list is above the cap', async () => {
    const res = await runAs(w.admin.id, async () =>
      GET({
        url: new URL('/data/export?format=csv', 'http://localhost'),
        locals: { user: { id: w.admin.id } },
      } as never),
    );
    expect(res.status).toBe(413);
    expect(await res.text()).toMatch(/^Export is limited to 1 records; this list has \d+\./);
  });
});
