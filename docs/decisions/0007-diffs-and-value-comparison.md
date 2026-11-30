# 0007. Drop unchanged fields, and compare values as text

- Status: Accepted
- Date: 2026-11-29

## Context

Agents often resend values a record already has. HubSpot returns numbers as text (`"50000"`),
while agents send real numbers. Without care, unchanged fields would trigger approvals for
nothing.

## Decision

- **Drop unchanged fields:** `diffChange` compares each field with the current record and drops
  fields that wouldn't change, before the rules are checked. What's left is also what gets written.
- **Compare as text:** `sameValue` compares values as text. `50000` matches `"50000"`, `true`
  matches `"true"`, and empty text matches `null`.
- **Not as numbers:** text comparison keeps zip codes and phone numbers exact. `"0123"` doesn't
  match `"123"`, and `"50000.00"` doesn't match `50000`.
- **Creates and deletes:** a create lists each non-empty field going from empty to its value. A
  delete lists each non-empty field being cleared.

## Consequences

- An update where nothing would change is allowed and writes nothing.
- A difference that's only formatting (`"50000.00"` against `50000`) counts as a change.
