import { describe, expect, it } from 'vitest';
import {
  calendarViewKey,
  newRecordSearch,
  parseSlotPrefill,
  parseStoredView,
  rescheduleRefusal,
  serializeView,
  toEventInput,
} from './calendarView';

describe('remembered view', () => {
  it('round-trips a view and date', () => {
    const v = { view: 'timeGridWeek', date: '2030-05-06' } as const;
    expect(parseStoredView(serializeView(v))).toEqual(v);
  });
  it.each([
    null,
    '',
    'not json',
    '[]',
    '{"view":"dayGridYear","date":"2030-05-06"}',
    '{"view":"timeGridDay","date":"yesterday"}',
    '{"view":"timeGridDay","date":"2030-13-45"}',
    '{"view":"timeGridDay"}',
  ])('ignores %j', (raw) => {
    expect(parseStoredView(raw)).toBeNull();
  });
  it('keys per user', () => {
    expect(calendarViewKey('a')).not.toBe(calendarViewKey('b'));
  });
});

describe('empty-slot prefill', () => {
  it('puts the slot instant and the all-day flag on the new-record URL', () => {
    const slot = new Date('2030-05-06T09:30:00Z');
    const timed = new URLSearchParams(newRecordSearch('t1', slot, false));
    expect(timed.get('type')).toBe('t1');
    expect(timed.get('start')).toBe('2030-05-06T09:30:00.000Z');
    expect(timed.has('allDay')).toBe(false);
    expect(new URLSearchParams(newRecordSearch('t1', slot, true)).get('allDay')).toBe('1');
  });
  it('reads it back, and refuses a bad start', () => {
    const search = new URLSearchParams(
      newRecordSearch('t1', new Date('2030-05-06T00:00:00Z'), true),
    );
    expect(parseSlotPrefill(search)).toEqual({ start: '2030-05-06T00:00:00.000Z', allDay: true });
    expect(parseSlotPrefill(new URLSearchParams('type=t1'))).toBeNull();
    expect(parseSlotPrefill(new URLSearchParams('start=soon'))).toBeNull();
  });
});

describe('toEventInput', () => {
  const base = {
    id: 'r1',
    title: 'Call',
    start: '2030-05-06T09:00:00.000Z',
    end: null,
    allDay: false,
    assigneeId: 'u1',
    color: '#ff0000',
    editable: false,
    version: 'v1',
  };
  it('carries colour, editability and the version', () => {
    const input = toEventInput(base);
    expect(input).toMatchObject({ id: 'r1', color: '#ff0000', editable: false });
    expect(input.extendedProps.version).toBe('v1');
    expect('end' in input).toBe(false);
  });
  it('keeps an end', () => {
    expect(toEventInput({ ...base, end: '2030-05-06T10:00:00.000Z' }).end).toBe(
      '2030-05-06T10:00:00.000Z',
    );
  });
});

describe('rescheduleRefusal', () => {
  it('maps the endpoint status to a message kind', () => {
    expect(rescheduleRefusal(403)).toBe('forbidden');
    expect(rescheduleRefusal(409)).toBe('conflict');
    expect(rescheduleRefusal(400)).toBe('generic');
    expect(rescheduleRefusal(500)).toBe('generic');
  });
});
