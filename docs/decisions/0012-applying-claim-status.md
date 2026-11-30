# 0012. An `applying` status that claims a change before writing it

- Status: Accepted
- Date: 2026-11-30

## Context

Two people (or the CLI and the MCP server) might approve the same change at the same moment.
Only one of them may write it to the CRM.

## Decision

- **The claim:** before writing, the gate moves a change to `applying` with a compare-and-set
  (`Store.setStatus` only updates from an expected status). Only one process can win.
- **The result:** after the write, the change moves to `applied` or `failed`.
- **Allowed changes:** they're saved as `applying` straight away when proposed.
- **The schema:** the status was added by editing migration 1 rather than adding migration 2,
  because no version of dealgate had been released. After the first release, migrations are
  never edited.

## Consequences

- A change left in `applying` means a process stopped partway. A person should check the CRM.
  A command to resolve these can be added later.
