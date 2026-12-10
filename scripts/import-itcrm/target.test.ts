import { describe, expect, it } from 'vitest';
import { main, parseArgs } from './cli';
import { checkTarget } from './target';

const APP = 'postgresql://app:pw@127.0.0.1:5432/lit';

describe('checkTarget', () => {
  it('requires --db and never falls back to DATABASE_URL', () => {
    expect(checkTarget(undefined, { DATABASE_URL: APP }, false)).toMatchObject({ ok: false });
    expect(checkTarget('mysql://localhost/x', {}, false)).toMatchObject({ ok: false });
    expect(checkTarget('not a url', {}, false)).toMatchObject({ ok: false });
  });

  it('accepts local hosts and sockets', () => {
    for (const db of [
      'postgresql://u:p@127.0.0.1:5441/lit',
      'postgres://u@localhost/lit',
      'postgresql://u@[::1]:5441/lit',
      'postgresql:///lit?host=/var/run/postgresql',
    ]) {
      expect(checkTarget(db, { DATABASE_URL: APP }, false)).toEqual({ ok: true });
    }
  });

  it('refuses a remote host or the app database unless --i-mean-it', () => {
    const remote = 'postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require';
    expect(checkTarget(remote, {}, false)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not local/),
    });
    expect(
      checkTarget('postgresql://u@db.example.com/lit?host=db.example.com', {}, false),
    ).toMatchObject({ ok: false });
    expect(checkTarget(remote, {}, true)).toEqual({ ok: true });
    const same = 'postgresql://app:other@127.0.0.1/lit';
    expect(checkTarget(same, { DATABASE_URL: APP }, false)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/DATABASE_URL/),
    });
    expect(checkTarget(same, { DATABASE_URL: APP }, true)).toEqual({ ok: true });
    expect(
      checkTarget('postgresql://app:pw@127.0.0.1:5432/other', { DATABASE_URL: APP }, false),
    ).toEqual({ ok: true });
  });
});

describe('CLI', () => {
  it('parses the documented flags', () => {
    expect(
      parseArgs([
        'src.sqlite',
        '--db',
        'postgresql://localhost/x',
        '--admin',
        'Alice',
        '--files',
        'f',
        '--dry-run',
      ]),
    ).toEqual({
      source: 'src.sqlite',
      db: 'postgresql://localhost/x',
      admin: 'Alice',
      files: 'f',
      dryRun: true,
      iMeanIt: false,
      help: false,
    });
    expect(parseArgs(['--db'])).toEqual({ error: '--db needs a value' });
    expect(parseArgs(['--nope'])).toEqual({ error: 'unknown option --nope' });
    expect(parseArgs(['a', 'b'])).toEqual({ error: 'unexpected argument b' });
  });

  it('refuses before touching anything: no --db, unsafe target, real run', async () => {
    const quiet = { DATABASE_URL: APP };
    const err = console.error;
    console.error = () => {};
    try {
      expect(await main(['src.sqlite'], quiet)).toBe(2);
      expect(await main(['src.sqlite', '--db', APP], quiet)).toBe(2);
      expect(await main(['package.json', '--db', 'postgresql://u@localhost:5441/x'], quiet)).toBe(
        2,
      );
    } finally {
      console.error = err;
    }
  });
});
