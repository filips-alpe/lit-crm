import { describe, expect, it } from 'vitest';
import { SSR_TIME_ZONE, displayTimeZone, formatScheduled } from './zone';

describe('formatScheduled', () => {
  const instant = '2026-12-10T22:30:00Z';
  it('formats the same instant in the given zone', () => {
    expect(formatScheduled(instant, { locale: 'en', timeZone: 'Europe/Riga' })).toContain(
      'Dec 11, 2026',
    );
    expect(formatScheduled(instant, { locale: 'en', timeZone: 'America/New_York' })).toContain(
      'Dec 10, 2026',
    );
  });
  it('shows the time for a timed value and only the date when all-day', () => {
    expect(formatScheduled(instant, { locale: 'en', timeZone: 'UTC' })).toMatch(/10:30/);
    const day = formatScheduled('2026-12-10T00:00:00Z', {
      locale: 'en',
      allDay: true,
      timeZone: 'Pacific/Auckland',
    });
    expect(day).toBe('Dec 10, 2026');
  });
  it('is empty for no or invalid input', () => {
    expect(formatScheduled(null)).toBe('');
    expect(formatScheduled('nope')).toBe('');
  });
});

describe('displayTimeZone', () => {
  it('is Europe/Riga during SSR (no window)', () => {
    expect(typeof window).toBe('undefined');
    expect(displayTimeZone()).toBe(SSR_TIME_ZONE);
    expect(SSR_TIME_ZONE).toBe('Europe/Riga');
  });
});
