---
id: LIT-30
title: 'Calendar view: month/week/day per user, drag to reschedule, colour by project'
status: Done
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - scheduling
  - calendar
milestone: m-2
dependencies:
  - LIT-28
  - LIT-20
references:
  - ~/projects/itcrm/classes/Task.class.php
  - ~/projects/itcrm/templates/Task/index.tpl
  - ~/projects/itcrm/js/calendar.js
priority: medium
type: feature
ordinal: 26000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm's Tasks screen is a fullcalendar (1.x) of rows by RemindDate for one chosen user (switcher built from the reminders strip): month, week and day views, all-day events, event colour from the order, click to edit in a popup, drag to reschedule (`Task/Move`), the last view/date remembered per session, Latvian locale. lit-crm has no calendar.

Add a calendar route over schedulable records (LIT-28). Use a maintained calendar library (FullCalendar v6 or similar) behind a small component; do not port the 2012 plugin. Events load through a JSON endpoint that goes through the RLS-scoped client, windowed by the visible range.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A /calendar route (nav item) with month, week and day views, Monday week start, en and lv labels, today/prev/next, and the last view and date remembered per user
- [x] #2 A user switcher listing assignees with scheduled records; defaults to the signed-in user; events come from /calendar/events?start&end for that assignee and are limited to records the viewer may read
- [x] #3 Event colour comes from the project colour (LIT-20), else the type colour; all-day events render in the all-day band; event title comes from the type's designated title field
- [x] #4 Clicking an event opens the record in the existing modal; the empty-slot click offers a new record of a schedulable type with `start` pre-filled
- [x] #5 Dragging or resizing an event updates `start`/`end`/`allDay` through the normal repo save (validation and history apply); records the viewer cannot write are not draggable; a refused write rolls the event back with a message
- [x] #6 Component and server tests, e2e (itcrm task-day-view / task-week-view parity): open day and week view, drag an event, forbidden record is not draggable
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC #4 verified in the BATON step 23 review: `e2e/calendar.e2e.ts` clicks an empty 14:00 slot in the week view, picks the type from the in-page picker (or goes straight to the form when only one type is schedulable) and checks the new record form has `start` on 2030-05-06. Event click -> record modal was already covered by the week-view test.
<!-- SECTION:NOTES:END -->
