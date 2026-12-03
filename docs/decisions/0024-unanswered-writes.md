# 0024. `resolve` also settles writes the CRM never answered

- Status: Accepted
- Date: 2026-12-03

## Context

When HubSpot doesn't answer a write, dealgate marks the change `failed`, because repeating it
could make a duplicate (ADR 0018). HubSpot may have made the change anyway. Then it was in the
CRM, but couldn't be undone. ADR 0023 covers changes stuck in `applying`, not these.

## Decision

- **Which changes:** only those where the write started and the CRM didn't clearly refuse it.
  That means no answer, an unreadable answer, an error the connector doesn't explain, or a
  write that dealgate made but couldn't record. Any other failed change stays as it is, so a
  person can't mark the wrong one applied.
- **No new status:** the change stays `failed`. Its `failed` entry in the audit log has
  `mayBeApplied: true`. If that's the latest entry for the change, it can be resolved. This
  needs no database change.
- **No 5-minute wait,** because nothing is still running.
- **The rest works as in ADR 0023:** the same command, checks and log entries. `dealgate pending`
  lists these changes too, and `approve` points to `resolve` when this happens.

## Consequences

- Marking a failed change applied clears its error, so it can be undone like any other.
- Changes that failed this way in 0.2.0 or earlier don't have the note, so they can't be resolved.
