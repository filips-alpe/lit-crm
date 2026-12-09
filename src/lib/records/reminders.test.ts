import { describe, expect, it } from 'vitest';
import { isReminderSelected, reminderSearch } from './reminders';

describe('reminderSearch', () => {
  it('sets scheduled=1 and the assignee, keeps other filters, drops the page', () => {
    const search = new URLSearchParams('type=t1&page=3&q=x');
    const params = new URLSearchParams(reminderSearch(search, 'u1'));
    expect(params.get('scheduled')).toBe('1');
    expect(params.get('assignee')).toBe('u1');
    expect(params.get('type')).toBe('t1');
    expect(params.get('q')).toBe('x');
    expect(params.has('page')).toBe(false);
  });

  it('"All" (null) drops the assignee filter', () => {
    const params = new URLSearchParams(
      reminderSearch(new URLSearchParams('assignee=u1&scheduled=1'), null),
    );
    expect(params.has('assignee')).toBe(false);
    expect(params.get('scheduled')).toBe('1');
  });

  it('starts with "?" from an empty query', () => {
    expect(reminderSearch(new URLSearchParams(), null)).toBe('?scheduled=1');
  });
});

describe('isReminderSelected', () => {
  it('matches only a scheduled list with the same assignee', () => {
    const s = new URLSearchParams('scheduled=1&assignee=u1');
    expect(isReminderSelected(s, 'u1')).toBe(true);
    expect(isReminderSelected(s, 'u2')).toBe(false);
    expect(isReminderSelected(s, null)).toBe(false);
    expect(isReminderSelected(new URLSearchParams('scheduled=1'), null)).toBe(true);
    expect(isReminderSelected(new URLSearchParams('assignee=u1'), 'u1')).toBe(false);
  });
});
