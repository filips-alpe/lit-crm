import { describe, expect, it } from 'vitest';
import { PERIOD_PRESETS, periodRange } from './period';

// Wednesday 2026-12-09, late in the UTC day.
const NOW = new Date('2026-12-09T22:30:00Z');
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('periodRange', () => {
  it('is null for all', () => {
    expect(periodRange('all', NOW)).toBeNull();
  });

  it.each([
    ['today', { gte: d('2026-12-09'), lt: d('2026-12-10') }],
    ['yesterday', { gte: d('2026-12-08'), lt: d('2026-12-09') }],
    ['last7', { gte: d('2026-12-03'), lt: d('2026-12-10') }],
    ['month', { gte: d('2026-12-01'), lt: d('2027-01-01') }],
    ['year', { gte: d('2026-01-01'), lt: d('2027-01-01') }],
    ['tomorrow', { gte: d('2026-12-10'), lt: d('2026-12-11') }],
    ['next7', { gte: d('2026-12-09'), lt: d('2026-12-16') }],
    ['next30', { gte: d('2026-12-09'), lt: d('2027-01-08') }],
    ['future', { gte: d('2026-12-10') }],
    ['past', { lt: d('2026-12-09') }],
  ] as const)('%s', (preset, range) => {
    expect(periodRange(preset, NOW)).toEqual(range);
  });

  it('covers every preset', () => {
    for (const preset of PERIOD_PRESETS) {
      const range = periodRange(preset, NOW);
      if (preset === 'all') continue;
      expect(range).not.toBeNull();
    }
  });

  it('rolls a month over the year end', () => {
    expect(periodRange('month', new Date('2026-12-31T23:59:59Z'))).toEqual({
      gte: d('2026-12-01'),
      lt: d('2027-01-01'),
    });
  });
});
