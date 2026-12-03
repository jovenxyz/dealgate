# Architecture decision records

Each file records one decision: the situation, what was decided, and what follows from it.
They answer "why is it like this?" for people and for future Claude sessions.

| #                                                | Decision                                                                | Status   | Date       |
| ------------------------------------------------ | ----------------------------------------------------------------------- | -------- | ---------- |
| [0001](0001-product-direction.md)                | Build a safety layer for AI agents, not a CRM sync framework            | Accepted | 2026-11-27 |
| [0002](0002-tech-stack.md)                       | TypeScript on Node 22, pnpm, Biome and Vitest                           | Accepted | 2026-11-27 |
| [0003](0003-ci.md)                               | CI on Ubuntu only, with actions pinned to commit SHAs                   | Accepted | 2026-11-27 |
| [0004](0004-rules-file-format.md)                | A YAML rules file, blocked by default, with the CRM's own field names   | Accepted | 2026-11-28 |
| [0005](0005-single-package.md)                   | One npm package, organised by folders                                   | Accepted | 2026-11-28 |
| [0006](0006-value-rules-and-limits.md)           | Value rules that only tighten, the `decision` key, and a change limit   | Accepted | 2026-11-28 |
| [0007](0007-diffs-and-value-comparison.md)       | Drop unchanged fields, and compare values as text                       | Accepted | 2026-11-29 |
| [0008](0008-fake-crm-and-demo-data.md)           | A fake CRM that behaves like HubSpot, with made-up demo data            | Accepted | 2026-11-29 |
| [0009](0009-sqlite-storage.md)                   | Store data in SQLite with Node's built-in `node:sqlite`                 | Accepted | 2026-11-29 |
| [0010](0010-audit-log-and-change-ids.md)         | An append-only audit log, and change IDs that count up                  | Accepted | 2026-11-29 |
| [0011](0011-request-semantics.md)                | How a request with several changes is handled                           | Accepted | 2026-11-30 |
| [0012](0012-applying-claim-status.md)            | An `applying` status that claims a change before writing it             | Accepted | 2026-11-30 |
| [0013](0013-conflict-check-on-approve.md)        | Check for edits made since the agent asked, before applying an approval | Accepted | 2026-11-30 |
| [0014](0014-undo-semantics.md)                   | What undo does for each kind of change                                  | Accepted | 2026-11-30 |
| [0015](0015-dry-runs-not-stored.md)              | Dry runs are not stored or logged                                       | Accepted | 2026-11-30 |
| [0016](0016-cli-and-demo-mode.md)                | The CLI, and a demo mode backed by a SQLite file                        | Accepted | 2026-11-30 |
| [0017](0017-mcp-server.md)                       | The MCP server: five tools, reads limited by the rules, stdio only      | Accepted | 2026-11-30 |
| [0018](0018-hubspot-connector.md)                | The HubSpot connector: one access token, plain HTTP, careful retries    | Accepted | 2026-12-01 |
| [0019](0019-agents-only-touch-listed-objects.md) | Agents can only propose changes to objects the rules file lists         | Accepted | 2026-12-01 |
| [0020](0020-npm-package-and-releases.md)         | Publish to npm by hand, under Apache-2.0, with a checked package        | Accepted | 2026-12-01 |
| [0021](0021-demo-gif.md)                         | Record the demo GIF from a script, with VHS in Docker                   | Accepted | 2026-12-01 |
| [0022](0022-hidden-fields.md)                    | Hidden fields: agents can't read, search by or change them              | Accepted | 2026-12-02 |
| [0023](0023-resolving-stuck-changes.md)          | A person settles changes stuck in `applying`                            | Accepted | 2026-12-03 |
| [0024](0024-unanswered-writes.md)                | `resolve` also settles writes the CRM never answered                    | Accepted | 2026-12-03 |

## Adding an ADR

1. Copy the template below into `NNNN-short-title.md`, using the next number.
2. Fill it in. Keep it short; link to code or other ADRs instead of repeating them.
3. Add a row to the table above.
4. Commit it in the same pull request as the change it describes.

## Changing a decision

Don't rewrite an accepted ADR. Write a new one that says `Supersedes NNNN`, and change the old
one's status to `Superseded by MMMM`. Fixing typos or links in place is fine.

## Template

```markdown
# NNNN. Title in plain words

- Status: Proposed | Accepted | Superseded by MMMM
- Date: YYYY-MM-DD

## Context

What situation or problem led to this decision.

## Decision

What was decided, specifically.

## Consequences

What follows, good and bad, including follow-up work.
```
