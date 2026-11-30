# 0010. An append-only audit log, and change IDs that count up

- Status: Accepted
- Date: 2026-11-29

## Context

The audit log is a promise: a permanent record of what agents and people did. People also need
to refer to changes easily, as in `dealgate approve 42`.

## Decision

- **Append-only:** database triggers on `audit_log` refuse every `UPDATE` and `DELETE`, even
  through raw SQL. Entries can only be added.
- **Change IDs** are integers that count up from 1 (`AUTOINCREMENT`), so they're never reused.
- **Request IDs:** requests group the changes an agent sends together. Their IDs are the
  agent's own `requestId` if it sent one (so retries are recognised), or a random UUID.
- **Audit events:** `proposed`, `approved`, `rejected`, `applied`, `failed`, `undone`.

## Consequences

- The triggers protect against code and mistakes, not against someone who owns the file. They
  can still delete the file itself.
- Short IDs are easy to type and read in the CLI.
