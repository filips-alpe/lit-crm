import { describe, expect, it } from 'vitest';
import { applyScheduleRules, isSchedulable, scheduleState } from './schedule';

const f = (writeTo: string) => ({ id: writeTo, label: writeTo, kind: 'text' as const, writeTo });

describe('isSchedulable', () => {
  it('is true when the layout writes to start', () => {
    expect(isSchedulable({ fields: [f('title'), f('start')] })).toBe(true);
  });
  it('is false otherwise, even with end or assignee', () => {
    expect(isSchedulable({ fields: [f('title'), f('end'), f('assigneeId')] })).toBe(false);
  });
});

describe('applyScheduleRules', () => {
  it('requires an assignee once start is set', () => {
    const r = applyScheduleRules({ start: '2026-12-10T09:30:00Z' });
    expect(r.errors).toEqual({ assigneeId: 'assigneeRequired' });
  });
  it('puts the assignee error on start when the layout has no assignee field', () => {
    const r = applyScheduleRules({ start: '2026-12-10T09:30:00Z' }, { assigneeField: 'start' });
    expect(r.errors).toEqual({ start: 'assigneeRequired' });
  });
  it('accepts a start with an assignee and sets allDay false', () => {
    const r = applyScheduleRules({ start: '2026-12-10T09:30:00Z', assigneeId: 'u1' });
    expect(r).toEqual({ errors: {}, values: { allDay: false } });
  });
  it('refuses an end before the start, accepts equal or later', () => {
    const base = { start: '2026-12-10T09:30:00Z', assigneeId: 'u1' };
    expect(applyScheduleRules({ ...base, end: '2026-12-10T09:29:00Z' }).errors).toEqual({
      end: 'endBeforeStart',
    });
    expect(applyScheduleRules({ ...base, end: '2026-12-10T09:30:00Z' }).errors).toEqual({});
    expect(applyScheduleRules({ ...base, end: '2026-12-11T00:00:00Z' }).errors).toEqual({});
  });
  it('sets allDay for a 00:00 start', () => {
    const r = applyScheduleRules({ start: '2026-12-10T00:00:00Z', assigneeId: 'u1' });
    expect(r.values.allDay).toBe(true);
  });
  it('sets allDay from the toggle at any time', () => {
    const r = applyScheduleRules({
      start: '2026-12-10T09:30:00Z',
      assigneeId: 'u1',
      allDay: true,
    });
    expect(r.values.allDay).toBe(true);
  });
  it('clears end and allDay when start is cleared, with no errors', () => {
    for (const start of [undefined, null, '']) {
      expect(applyScheduleRules({ start, end: '2026-12-10T09:30:00Z', allDay: true })).toEqual({
        errors: {},
        values: { end: null, allDay: null },
      });
    }
  });
});

describe('scheduleState', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  it('is overdue before now, upcoming at or after now', () => {
    expect(scheduleState('2026-12-10T11:59:59Z', now)).toBe('overdue');
    expect(scheduleState('2026-12-10T12:00:00Z', now)).toBe('upcoming');
    expect(scheduleState(new Date('2027-01-01T00:00:00Z'), now)).toBe('upcoming');
  });
  it('is none without a valid start', () => {
    expect(scheduleState(null, now)).toBeNull();
    expect(scheduleState(undefined, now)).toBeNull();
    expect(scheduleState('not a date', now)).toBeNull();
  });
});
