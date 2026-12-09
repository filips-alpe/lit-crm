import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ReminderStrip from './ReminderStrip.svelte';

const now = new Date('2026-06-15T12:00:00Z');
const entries = [
  { assigneeId: null, name: null, start: new Date('2026-06-14T09:00:00Z'), count: 3 },
  { assigneeId: 'u1', name: 'Alice', start: new Date('2026-06-14T09:00:00Z'), count: 2 },
  { assigneeId: 'u2', name: null, start: new Date('2026-06-18T09:00:00Z'), count: 1 },
];
const hrefFor = (id: string | null) => `/data?scheduled=1${id ? `&assignee=${id}` : ''}`;

describe('ReminderStrip', () => {
  it('lists All first, then each assignee with count and state, linking to the filter', () => {
    render(ReminderStrip, { entries, hrefFor, now });
    const nav = document.querySelector('nav[aria-label="Reminders"]');
    expect(nav).not.toBeNull();
    const links = Array.from(nav!.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/data?scheduled=1',
      '/data?scheduled=1&assignee=u1',
      '/data?scheduled=1&assignee=u2',
    ]);
    expect(links[0].textContent).toContain('All');
    expect(links[0].textContent).toContain('3 pending');
    expect(links[1].textContent).toContain('Alice');
    expect(links[1].querySelector('[data-schedule]')?.getAttribute('data-schedule')).toBe(
      'overdue',
    );
    expect(links[2].textContent).toContain('Unknown user');
    expect(links[2].querySelector('[data-schedule]')?.getAttribute('data-schedule')).toBe(
      'upcoming',
    );
  });

  it('marks the selected entry as current', () => {
    render(ReminderStrip, { entries, hrefFor, now, selected: (id) => id === 'u1' });
    const current = document.querySelectorAll('a[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('data-assignee')).toBe('u1');
  });

  it('renders nothing without entries', () => {
    render(ReminderStrip, { entries: [], hrefFor });
    expect(document.querySelector('nav')).toBeNull();
  });
});
