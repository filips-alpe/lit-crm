---
id: LIT-46
title: 'create-lit-crm customer preset: one command from nothing to a shareable link'
status: To Do
assignee: []
created_date: '2026-12-16 09:29'
updated_date: '2026-12-16 14:36'
labels:
  - customer-starter
  - ow-deliver
dependencies:
  - LIT-42
  - LIT-43
  - LIT-44
  - LIT-45
priority: high
ordinal: 46000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Setting up the last customer site took so long that the opportunity may have been lost. The next customer should get a live branded app and invite link from one command plus the fewest possible manual steps.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One command takes a brand file and admin user, installs customer-chat, omits the Franklin demo, and sets up GitHub, Vercel, Neon and the Overwatch connection env vars
- [ ] #2 It ends by printing the live URL and the invite link
- [ ] #3 Remaining manual steps, such as creating the Overwatch app token, are printed and documented
- [ ] #4 A dry run with a dummy customer reaches a working chat, filing a ticket in Overwatch, and the elapsed time is recorded
<!-- AC:END -->
