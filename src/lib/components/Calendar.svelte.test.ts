import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Calendar from './Calendar.svelte';
import { calendarViewKey } from '$lib/records/calendarView';

const events = [
  {
    id: 'r1',
    title: 'Plant the beds',
    start: '2030-05-06T09:00:00.000Z',
    end: '2030-05-06T10:00:00.000Z',
    allDay: false,
    assigneeId: 'u1',
    color: '#aa3300',
    editable: true,
    version: 'v1',
  },
  {
    id: 'r2',
    title: 'Locked job',
    start: '2030-05-07T00:00:00.000Z',
    end: null,
    allDay: true,
    assigneeId: 'u1',
    color: '#0033aa',
    editable: false,
    version: 'v1',
  },
];

const noop = () => {};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(
    calendarViewKey('u1'),
    JSON.stringify({ view: 'timeGridWeek', date: '2030-05-06' }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Calendar', () => {
  it('opens on the remembered view, Monday first, and asks for the window and assignee', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () =>
      Response.json({ events }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(Calendar, {
      userId: 'u1',
      assignee: 'u1',
      onEventClick: noop,
      onSlotClick: noop,
    });
    await expect.element(page.getByText('Plant the beds')).toBeVisible();
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://x');
    expect(url.pathname).toBe('/calendar/events');
    expect(url.searchParams.get('assignee')).toBe('u1');
    // The week of 2030-05-06 (a Monday) starts on that day: the first column header is Mon 6.
    expect(new Date(url.searchParams.get('start') ?? '').toISOString()).toBe(
      '2030-05-06T00:00:00.000Z',
    );
    // All-day events render in the all-day band.
    await expect.element(page.getByText('Locked job')).toBeVisible();
  });

  it('colours events and remembers a changed view', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ events })),
    );
    render(Calendar, { userId: 'u1', onEventClick: noop, onSlotClick: noop });
    await expect.element(page.getByText('Plant the beds')).toBeVisible();
    const el = [...document.querySelectorAll<HTMLElement>('.fc-event')].find((e) =>
      e.textContent?.includes('Plant the beds'),
    );
    expect(el).toBeDefined();
    expect(getComputedStyle(el as HTMLElement).backgroundColor).toBe('rgb(170, 51, 0)');
    await page.getByRole('button', { name: 'day', exact: true }).click();
    await vi.waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(calendarViewKey('u1')) ?? '{}');
      expect(stored.view).toBe('timeGridDay');
    });
  });

  it('opens the record on an event click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ events })),
    );
    const onEventClick = vi.fn();
    render(Calendar, { userId: 'u1', onEventClick, onSlotClick: noop });
    await page.getByText('Plant the beds').click();
    expect(onEventClick).toHaveBeenCalledWith('r1');
  });

  it('shows a message when the events cannot load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    );
    render(Calendar, { userId: 'u1', onEventClick: noop, onSlotClick: noop });
    await expect.element(page.getByText('Could not load events.')).toBeVisible();
  });
});
