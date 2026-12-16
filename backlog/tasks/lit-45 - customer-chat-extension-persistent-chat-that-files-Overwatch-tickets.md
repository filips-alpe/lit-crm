---
id: LIT-45
title: 'customer-chat extension: persistent chat that files Overwatch tickets'
status: To Do
assignee: []
created_date: '2026-12-16 09:29'
updated_date: '2026-12-16 14:36'
labels:
  - customer-starter
  - ow-deliver
dependencies:
  - LIT-42
priority: high
ordinal: 45000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Customers request changes by chatting, need their history from day one, and the owner needs to see where each conversation is going. Threads and messages should be lit-crm records so grants, history and export apply. The standalone rayfg app is disposable; its server-side Overwatch filing call is a reference only. Verify early that row-level security can give the customer only their own threads and the admin all of them.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Messages are stored as records with role, time and Overwatch command id, and survive reload
- [ ] #2 The customer sees only their own threads; the admin sees all threads and the tickets each produced
- [ ] #3 The Overwatch token never reaches the browser; a missing or refused connection shows a clear message and keeps the message
- [ ] #4 Chat is rate limited
- [ ] #5 Tickets from an account without a password are marked unverified so agents do not act on them without owner approval
- [ ] #6 The wording promises only what happens: the request was filed for review
<!-- AC:END -->
