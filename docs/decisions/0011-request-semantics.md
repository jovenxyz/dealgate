# 0011. How a request with several changes is handled

- Status: Accepted
- Date: 2026-11-30

## Context

One agent request can hold several changes that get different decisions. CRMs have no
transactions, so true all-or-nothing writes aren't possible.

## Decision

- **Blocked:** if any change is blocked, nothing in the request runs. Every change is marked
  `denied`, and the request gets a reason telling the agent to send it again without the
  blocked changes.
- **Over the limit:** if the request has more changes than `maxChangesPerRequest`, all of it
  waits for approval, including changes that would be allowed on their own.
- **Otherwise:** allowed changes run now, in the order sent, and the rest wait for approval,
  each under its own change ID.
- **Missing records:** a missing record or unknown object fails the request before anything is
  saved.
- **Retries:** sending the same `requestId` again returns the first result (`repeated: true`),
  and nothing runs twice. This also holds when two processes race.
- **CRM errors:** if the CRM rejects one write, that change is `failed` and the others still run.

## Consequences

- Agents get partial progress for independent changes, but never a half-run request that
  contained something forbidden.
- Requests whose changes depend on each other (for example, create a company, then a contact
  for it) aren't linked yet. That can be added later if needed.
