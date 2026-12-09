---
id: m-2
title: "itcrm parity"
---

## Description

Evolve lit-crm until the legacy itcrm PHP CRM (~/projects/itcrm) could run on it: every itcrm capability is either supported by a lit-crm type capability or consciously dropped, and the itcrm data can be imported as typed records.

Gap analysis: itcrm is a single-row-type CRM (Data/Orders/Types/Users/Filters/Task) whose removed features (supplier/warehouse, TCPDF, invoices, Noma, permissions) are NOT in scope. Principle: gaps become type capabilities, not new tables.
