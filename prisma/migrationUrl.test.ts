import { describe, expect, it } from 'vitest';
import { resolveMigrationUrl } from './migrationUrl';

describe('resolveMigrationUrl', () => {
  it('prefers DIRECT_URL', () => {
    expect(
      resolveMigrationUrl({
        DIRECT_URL: 'direct',
        DATABASE_URL_UNPOOLED: 'unpooled',
        DATABASE_URL: 'pooled',
      }),
    ).toBe('direct');
  });

  it("falls back to DATABASE_URL_UNPOOLED (Vercel's Neon integration)", () => {
    expect(resolveMigrationUrl({ DATABASE_URL_UNPOOLED: 'unpooled', DATABASE_URL: 'pooled' })).toBe(
      'unpooled',
    );
  });

  it('falls back to DATABASE_URL', () => {
    expect(resolveMigrationUrl({ DATABASE_URL: 'pooled' })).toBe('pooled');
  });

  it('skips empty values', () => {
    expect(
      resolveMigrationUrl({ DIRECT_URL: '', DATABASE_URL_UNPOOLED: ' ', DATABASE_URL: 'pooled' }),
    ).toBe('pooled');
  });

  it('is undefined when nothing is set', () => {
    expect(resolveMigrationUrl({})).toBeUndefined();
  });
});
