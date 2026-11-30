# 0008. A fake CRM that behaves like HubSpot, with made-up demo data

- Status: Accepted
- Date: 2026-11-29

## Context

The gate needs a CRM to test against without a HubSpot account or network access. The fake
should surface the same type mismatches the real CRM causes.

## Decision

- **One interface:** every CRM implements `Connector` (`get`, `search`, `create`, `update`,
  `delete`). Failures the agent should hear about are `CrmError`, with code `not_found` or
  `unknown_object`.
- **The fake:** `MemoryConnector` keeps records in memory.
  - **Text values:** like HubSpot, it stores numbers and true/false as text.
  - **Copies:** it copies records in and out.
  - **Search:** exact values only.
  - **IDs:** new IDs start after the highest numeric ID it was given.
- **Demo data:** `demoRecords()` provides 3 companies, 4 contacts and 4 deals, all made up,
  with HubSpot field names, `.example` email domains and fictional 555-01xx phone numbers.

## Consequences

- Tests and demos never touch real customer data.
- An in-memory fake forgets everything when the process ends, so separate CLI commands can't
  share it. See ADR 0016 for the file-backed demo mode.
