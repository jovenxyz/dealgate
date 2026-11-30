# 0014. What undo does for each kind of change

- Status: Accepted
- Date: 2026-11-30

## Context

Undo must be safe when other people have edited the CRM since dealgate wrote to it, and honest
about what it can't restore.

## Decision

Only `applied` changes can be undone, and undo is never checked against the rules (a person is
acting).

- **Update:** restore each field that still holds the value dealgate wrote. Fields someone
  changed since are left alone and reported as `skipped`, with the expected and current values.
- **Create:** delete the record, unless someone edited any of its fields since. In that case,
  refuse and name the fields. If the record is already gone, there's nothing left to undo.
- **Delete:** create the record again from the saved copy. The CRM gives it a **new ID**, which
  is reported as `recreatedRecordId`.

The change then moves to `undone`, with an `undone` audit entry listing what was restored and
skipped.

## Consequences

- Undo never overwrites a person's later edit.
- Links that pointed at a deleted record's old ID don't come back with an undone delete.
