<script lang="ts">
  import { Calendar, type EventDropArg } from '@fullcalendar/core';
  import lvLocale from '@fullcalendar/core/locales/lv';
  import dayGridPlugin from '@fullcalendar/daygrid';
  import timeGridPlugin from '@fullcalendar/timegrid';
  import interactionPlugin, { type EventResizeDoneArg } from '@fullcalendar/interaction';
  import { untrack } from 'svelte';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import type { CalendarEvent } from '$lib/records/calendar';
  import {
    DEFAULT_CALENDAR_VIEW,
    type CalendarViewName,
    calendarViewKey,
    parseStoredView,
    rescheduleRefusal,
    serializeView,
    toEventInput,
  } from '$lib/records/calendarView';
  import * as m from '$lib/paraglide/messages.js';
  import { getLocale } from '$lib/paraglide/runtime';

  // LIT-30: a thin wrapper over FullCalendar v6. Month/week/day, Monday start, the viewer's
  // locale. It runs in UTC because a stored date is a UTC wall-clock (see fields/inputHelpers):
  // what the record form shows is what the grid shows, whatever zone the browser is in.
  let {
    userId,
    assignee,
    onEventClick,
    onSlotClick,
    refreshKey = 0,
  }: {
    /** Keys the remembered view and date. */
    userId: string;
    /** `undefined`: every assignee. */
    assignee?: string;
    onEventClick: (id: string) => void;
    onSlotClick: (slot: Date, allDay: boolean) => void;
    /** Bump to refetch (after the record modal saved something). */
    refreshKey?: number;
  } = $props();

  let host = $state<HTMLDivElement | null>(null);
  let message = $state('');
  let calendar: Calendar | null = null;

  async function fetchEvents(start: Date, end: Date): Promise<CalendarEvent[]> {
    const params = new SvelteURLSearchParams({
      start: start.toISOString(),
      end: end.toISOString(),
    });
    if (assignee) params.set('assignee', assignee);
    const res = await fetch(`/calendar/events?${params.toString()}`);
    if (!res.ok) throw new Error(String(res.status));
    const body: { events: CalendarEvent[] } = await res.json();
    return body.events;
  }

  $effect(() => {
    const el = host;
    if (!el) return;
    const stored = untrack(() => {
      try {
        return parseStoredView(localStorage.getItem(calendarViewKey(userId)));
      } catch {
        return null;
      }
    });
    const cal = new Calendar(el, {
      plugins: [dayGridPlugin, timeGridPlugin, interactionPlugin],
      timeZone: 'UTC',
      initialView: stored?.view ?? DEFAULT_CALENDAR_VIEW,
      ...(stored ? { initialDate: stored.date } : {}),
      firstDay: 1,
      height: 'auto',
      nowIndicator: true,
      selectable: false,
      editable: true,
      eventStartEditable: true,
      eventDurationEditable: true,
      locales: [lvLocale],
      locale: getLocale(),
      headerToolbar: {
        left: 'prev,next today',
        center: 'title',
        right: 'dayGridMonth,timeGridWeek,timeGridDay',
      },
      events: (info, success, failure) => {
        fetchEvents(info.start, info.end)
          .then((events) => {
            message = '';
            success(events.map(toEventInput));
          })
          .catch((err: unknown) => {
            message = m.happy_mellow_swallow_gleam();
            failure(err instanceof Error ? err : new Error('load failed'));
          });
      },
      datesSet: (info) => {
        // The view's current date is its start, except a month grid, whose start is padded.
        const date = (info.view.type === 'dayGridMonth' ? info.view.currentStart : info.start)
          .toISOString()
          .slice(0, 10);
        try {
          localStorage.setItem(
            calendarViewKey(userId),
            serializeView({ view: info.view.type as CalendarViewName, date }),
          );
        } catch {
          // Private mode or a full store: the place is simply not remembered.
        }
      },
      eventClick: (info) => {
        info.jsEvent.preventDefault();
        onEventClick(info.event.id);
      },
      dateClick: (info) => onSlotClick(info.date, info.allDay),
      eventDrop: (info) => void reschedule(info),
      eventResize: (info) => void reschedule(info),
    });
    cal.render();
    calendar = cal;
    return () => {
      cal.destroy();
      calendar = null;
    };
  });

  // The assignee or a save elsewhere changed what the grid should show.
  let fetched = '';
  $effect(() => {
    const key = `${assignee ?? ''}|${refreshKey}`;
    // The first key is what the calendar's own first load already used.
    if (fetched && fetched !== key) calendar?.refetchEvents();
    fetched = key;
  });

  async function reschedule({ event, revert }: EventDropArg | EventResizeDoneArg) {
    message = '';
    try {
      const res = await fetch('/calendar/reschedule', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: event.id,
          start: event.start?.toISOString(),
          end: event.end ? event.end.toISOString() : null,
          allDay: event.allDay,
          version: event.extendedProps.version,
        }),
      });
      if (res.ok) {
        const body: { version: string } = await res.json();
        // The next drag of this event must carry the version this save produced.
        event.setExtendedProp('version', body.version);
        return;
      }
      const reason = rescheduleRefusal(res.status);
      message =
        reason === 'forbidden'
          ? m.green_aware_weasel_win()
          : reason === 'conflict'
            ? m.glad_sad_mule_grasp()
            : m.same_dirty_gopher_play();
    } catch {
      message = m.same_dirty_gopher_play();
    }
    revert();
  }
</script>

<div class="flex flex-col gap-2">
  <div role="alert" aria-live="assertive" data-testid="calendar-message">
    {#if message}
      <p class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
        {message}
      </p>
    {/if}
  </div>
  <div bind:this={host} data-testid="calendar" class="lit-calendar"></div>
</div>
