/** Period presets for the record list (LIT-19), in the order the UI offers them. */
export const PERIOD_PRESETS = [
  'all',
  'today',
  'yesterday',
  'last7',
  'month',
  'year',
  'tomorrow',
  'next7',
  'next30',
  'future',
  'past',
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** The record column a period preset filters on. */
export const DATE_BASES = ['date', 'createdAt'] as const;
export type DateBasis = (typeof DATE_BASES)[number];

/** A half-open range `[gte, lt)`; a missing bound is unbounded. */
export interface PeriodRange {
  gte?: Date;
  lt?: Date;
}

const DAY_MS = 86_400_000;

/**
 * The range a preset covers relative to `now`, or `null` for `all`. Day, month and
 * year boundaries are UTC midnights (record `date` values are stored as UTC
 * midnights). `last7` is the 7 days ending today, `next7`/`next30` the 7/30 days
 * starting today; `future` starts tomorrow and `past` ends before today, so
 * today belongs to neither.
 */
export function periodRange(preset: PeriodPreset, now: Date): PeriodRange | null {
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth();
  const today = Date.UTC(y, mo, now.getUTCDate());
  const day = (offset: number) => new Date(today + offset * DAY_MS);
  switch (preset) {
    case 'all':
      return null;
    case 'today':
      return { gte: day(0), lt: day(1) };
    case 'yesterday':
      return { gte: day(-1), lt: day(0) };
    case 'last7':
      return { gte: day(-6), lt: day(1) };
    case 'month':
      return { gte: new Date(Date.UTC(y, mo, 1)), lt: new Date(Date.UTC(y, mo + 1, 1)) };
    case 'year':
      return { gte: new Date(Date.UTC(y, 0, 1)), lt: new Date(Date.UTC(y + 1, 0, 1)) };
    case 'tomorrow':
      return { gte: day(1), lt: day(2) };
    case 'next7':
      return { gte: day(0), lt: day(7) };
    case 'next30':
      return { gte: day(0), lt: day(30) };
    case 'future':
      return { gte: day(1) };
    case 'past':
      return { lt: day(0) };
  }
}
