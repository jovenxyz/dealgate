# 0015. Dry runs are not stored or logged

- Status: Accepted
- Date: 2026-11-30

## Context

Agents can ask what would happen to a request before making it (`dryRun: true`).

## Decision

A dry run reads the CRM, builds the diffs and checks the rules, then returns the decisions and
before/after lists:

- nothing is saved
- nothing is written to the CRM
- no audit entry is added
- change IDs, statuses and the request ID are `null`

## Consequences

- The audit log only records things that happened.
- There's no record of what agents tried in dry runs. If that's needed later, it can be a
  separate, clearly labelled log.
