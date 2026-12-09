import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ScheduleBadge from './ScheduleBadge.svelte';

const now = new Date('2026-06-15T12:00:00Z');

describe('ScheduleBadge', () => {
  it('a start before now is overdue, with text and colour', () => {
    render(ScheduleBadge, { start: new Date('2026-06-14T09:30:00Z'), now });
    const badge = document.querySelector<HTMLElement>('[data-schedule]');
    expect(badge?.dataset.schedule).toBe('overdue');
    expect(badge?.textContent).toContain('Overdue');
    expect(badge?.className).toContain('bg-red-100');
  });

  it('a start after now is upcoming', () => {
    render(ScheduleBadge, { start: '2026-06-20T09:30:00Z', now });
    const badge = document.querySelector<HTMLElement>('[data-schedule]');
    expect(badge?.dataset.schedule).toBe('upcoming');
    expect(badge?.textContent).toContain('Upcoming');
    expect(badge?.className).toContain('bg-sky-100');
  });

  it('shows the start time in the browser zone, and only the date when all day', () => {
    const start = new Date('2026-06-20T09:30:00Z');
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const timed = new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    }).format(start);
    const { unmount } = render(ScheduleBadge, { start, now });
    expect(document.querySelector('[data-schedule]')?.textContent).toContain(timed);
    unmount();

    render(ScheduleBadge, { start: new Date('2026-06-20T00:00:00Z'), allDay: true, now });
    const text = document.querySelector('[data-schedule]')?.textContent ?? '';
    expect(text).toContain('Jun 20, 2026');
    expect(text).not.toMatch(/\d:\d\d/);
  });

  it('renders nothing without a valid start', () => {
    render(ScheduleBadge, { start: null, now });
    render(ScheduleBadge, { start: 'not a date', now });
    render(ScheduleBadge, { start: 42, now });
    expect(document.querySelector('[data-schedule]')).toBeNull();
  });
});
