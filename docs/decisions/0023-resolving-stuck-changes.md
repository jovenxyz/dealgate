# 0023. A person settles changes stuck in `applying`

- Status: Accepted
- Date: 2026-12-03

## Context

If dealgate stops while it's writing a change, the change stays in `applying` (ADR 0012). It
can't be approved, rejected or undone, and dealgate can't be sure whether the CRM has it. If the
request had more changes, the ones queued after it are stuck too.

## Decision

- **`dealgate resolve <id>`** reads the CRM, shows whether the change looks applied, and prints
  the commands that settle it. A person then confirms with `--applied` or `--failed`. dealgate
  never decides by itself, and resolving writes nothing to the CRM.
- **Stuck means 5 minutes in `applying`.** One write takes far less, even with HubSpot's retries
  and timeouts. Newer ones can't be resolved. `dealgate pending` warns about stuck changes, on
  stderr, so its `--json` output stays a list of the changes waiting for approval.
- **`--applied` is refused when it can't be true:**
  - an update or delete with no saved copy of the record. dealgate saves one just before
    writing, so nothing was written.
  - a delete whose record still exists
- **A create needs `--record <id>`** with `--applied`, because undo deletes that record. To help
  find it, dealgate searches for records with the same first few text values. It leaves out
  dates, which CRMs search in their own formats. The search can miss a record, so dealgate never
  says a create didn't happen.
- **The gate checks its claim again just before writing.** Otherwise a slow process could write a
  change that a person had already marked failed. The check also restarts the 5 minutes, so the
  time a change spends queued doesn't count against its write.
- **The audit log** uses the existing `applied` and `failed` events, with the person's name and
  `resolved: true` in the details.
- **Agents can't resolve changes.** The MCP server has no tool for it.

## Consequences

- A change marked applied can be undone like any other.
- An agent that checks on a change marked failed is told to send it again as a new request.
- This doesn't cover a write that HubSpot never answered. That change is already `failed`, with a
  message to check HubSpot, and can't be marked applied yet.
