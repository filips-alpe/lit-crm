---
id: LIT-39
title: 'Community projects: template repo, Deploy button and create-lit-crm CLI'
status: To Do
assignee: []
created_date: '2026-12-13 10:39'
updated_date: '2026-12-13 10:39'
labels:
  - feature
dependencies: []
priority: high
ordinal: 35000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Let anyone create a lit-crm project and deploy it with push-to-deploy. lit-crm becomes a GitHub template: extensions plug in through extension points only (no core file surgery), a project manifest lists the extensions and the build installs them, a first deploy on Vercel + Neon is safe by default, the README has a Deploy button, and `bunx create-lit-crm` scaffolds, links and upgrades projects. Plan and step order: BATON.md (owner decisions 2026-12-13). Overwatch (lit-crm-overwatch TASK-119) is the first adopter.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Extensions can add a server handle and declare npm dependencies; no consumer needs to rewrite core files
- [ ] #2 A project manifest lists extensions (local path or git at a pinned ref); vercel-build installs them; franklin default unchanged
- [ ] #3 A fresh Neon database plus documented env is enough for a first deploy, and a public deploy is gated by default (no open login picker)
- [ ] #4 README has a Deploy-to-Vercel button and an 'Updating from upstream' section; template CI runs check, lint and unit tests
- [ ] #5 create-lit-crm scaffolds a project from a lit-crm ref, sets the upstream remote, writes the manifest, and its link/upgrade commands are tested with a mocked command runner
- [ ] #6 A fresh-eyes verifier scaffolds a project from an empty directory and builds it
<!-- AC:END -->
