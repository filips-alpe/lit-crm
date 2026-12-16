---
id: LIT-49
title: 'Owner-only: accounts and secrets for the customer demo and preset'
status: To Do
assignee: []
created_date: '2026-12-16 14:36'
labels:
  - customer-starter
dependencies: []
priority: medium
ordinal: 47600
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Steps an unattended run must not do: creating cloud resources and secrets. Needed before the demo ticket and the preset dry run can finish.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Vercel project and Neon database for the demo exist, with AUTH_SECRET set
- [ ] #2 An Overwatch app for the demo is connected with op file only and its token stored as a Vercel env var
- [ ] #3 OVERWATCH_URL set; domain chosen for the demo
<!-- AC:END -->
