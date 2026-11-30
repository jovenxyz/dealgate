# Architecture

How dealgate is built today. Parts that don't exist yet are marked **planned**. For why things
are this way, see [`decisions/`](decisions/README.md).

## The big picture

```
 AI agent                       person (sales ops, manager)
    │ propose changes                │ approve / reject / undo
    ▼                                ▼
 ┌──────────────────────────── Gate (src/gate) ───────────────────────────┐
 │ read record ─► diff ─► check rules ─► apply / hold / block ─► audit    │
 └────┬──────────────┬─────────────────┬───────────────────────┬──────────┘
      │              │                 │                       │
 CRM connector    diff.ts       policy engine            Store (SQLite)
 (src/crm)                      (src/policy)             (src/store)
      │                                                  requests, changes,
      ▼                                                  snapshots, audit log
 CRM (fake in-memory today; demo file and HubSpot planned)
```

Everything is one npm package (see ADR 0005). Planned front ends sit on top of the gate:
the CLI for people (step 9) and the MCP server for agents (step 10).

## Modules

| Path                      | What it does                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/change.ts`           | `Change` (create / update / delete) and `FieldValue` types.                                     |
| `src/policy/schema.ts`    | Zod schema for `dealgate.yaml`; fills in defaults.                                              |
| `src/policy/load.ts`      | `parsePolicy`, `loadPolicy`; `PolicyError` lists every problem with its location.               |
| `src/policy/evaluate.ts`  | `evaluateChange`, `evaluateChanges`, `strictest`: allow / approve / deny with reasons.          |
| `src/diff.ts`             | `diffChange` builds before/after per field and drops unchanged fields; `sameValue`.             |
| `src/crm/connector.ts`    | `Connector` interface (`get`, `search`, `create`, `update`, `delete`), `CrmRecord`, `CrmError`. |
| `src/crm/memory.ts`       | `MemoryConnector`: fake CRM in memory, stores values as text like HubSpot.                      |
| `src/crm/demo-data.ts`    | `demoRecords()`: made-up companies, contacts, deals.                                            |
| `src/store/sqlite.ts`     | `loadSqlite()`: loads `node:sqlite`, hiding only its experimental warning.                      |
| `src/store/migrations.ts` | Numbered schema migrations, tracked in SQLite's `user_version`.                                 |
| `src/store/store.ts`      | `Store`: requests, changes, snapshots, audit log; `StoreError`.                                 |
| `src/gate/gate.ts`        | `Gate`: `propose`, `approve`, `reject`, `undo`; `GateError`.                                    |
| `src/index.ts`            | Public exports.                                                                                 |

**Planned:**

- `src/cli/`: the `dealgate` command (step 9)
- a demo connector backed by `.dealgate/demo-crm.db` (step 9)
- `src/mcp/`: the MCP server (step 10)
- the HubSpot connector (step 11)

## A request, step by step (`Gate.propose`)

1. **Validate.** The agent name must not be empty and there must be at least one change.
2. **Repeat check.** If the agent sent a `requestId` that's already stored, return the stored
   result with `repeated: true`. Nothing runs again.
3. **Read.** For each change, read the target record: only the changed fields for an update,
   the whole record for a delete, nothing for a create. A missing record or unknown object
   throws `CrmError`, and **nothing is saved**.
4. **Diff.** `diffChange` drops fields that already have the requested value (compared as
   text) and records before/after for the rest.
5. **Evaluate.** `evaluateChanges` checks each change against the rules, plus request-wide
   limits.
6. **Decide statuses:**
   - any change denied → **every** change is `denied`; the request gets a "nothing was run" reason
   - over `maxChangesPerRequest` → **every** change is `pending`
   - otherwise → allowed changes are `applying`, changes needing approval are `pending`
7. **Dry run?** Return the decisions and diffs. Nothing is saved; no audit entries.
8. **Save** the request and its changes, with one `proposed` audit entry per change, in one
   transaction.
9. **Apply** each `applying` change in order: save a snapshot of the record, write to the
   CRM, then mark it `applied` (audit `applied`) or `failed` with the error (audit `failed`).

## Change statuses

```
              propose (blocked request)
  (new) ───────────────────────────────────────────► denied
    │
    ├── propose (needs approval / over limit) ──► pending ──reject──► rejected
    │                                               │
    │                                            approve
    │                                               ▼
    └── propose (allowed) ─────────────────────► applying ──► failed
                                                    │
                                                    ▼
                                                 applied ──undo──► undone
```

`applying` is a claim: moving a change into it only succeeds for one process, so a change is
never written twice. A change stuck in `applying` means a process stopped partway; check the CRM.

## Approve, reject, undo

- **approve(id, actor):** claims the change (`pending` → `applying`), then reads the record
  again. If any field no longer has the "before" value it had when the agent asked, nothing is
  written and the change is `failed` with a message naming the fields. Otherwise it applies the
  change as above.
- **reject(id, actor, note?):** `pending` → `rejected`. The note goes in the audit entry.
- **undo(id, actor):** only for `applied` changes.
  - update: restores each field that still holds dealgate's value; fields edited since are
    skipped and reported
  - create: deletes the record, unless someone edited it since (then it refuses)
  - delete: re-creates the record from the snapshot; the CRM gives it a **new ID**

  Then `applied` → `undone`, with an `undone` audit entry.

Acting on a change in the wrong status throws `GateError` (`wrong_status`) with a plain message,
for example "Change 1 is already applied, so it can't be approved."

## Storage (`src/store`)

SQLite through Node's built-in `node:sqlite`. Default file: `.dealgate/dealgate.db` in the
project (`Store.openInProject`), and the folder gets its own `.gitignore`.

| Table       | Holds                                                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requests`  | One row per agent call: ID, agent, decision, request-wide reasons.                                                                                    |
| `changes`   | One row per change: action, object, record ID, fields, diff, decision, reasons, status, who decided, error. IDs count up from 1 and are never reused. |
| `snapshots` | The record as it was just before dealgate wrote to it (one per change).                                                                               |
| `audit_log` | Every event, in order. Triggers reject `UPDATE` and `DELETE`.                                                                                         |

- **Shared access:** WAL mode and a 5-second busy timeout let several processes (CLI and MCP
  server) share the file.
- **Transactions:** `Store.transaction()` uses `BEGIN IMMEDIATE` and refuses async callbacks.
- **Status changes:** `setStatus` only moves a change from expected statuses (compare-and-set).

Audit events: `proposed`, `approved`, `rejected`, `applied`, `failed`, `undone`.

## The rules file

`dealgate.yaml`, validated by `src/policy/schema.ts`. The commented reference is
[`examples/dealgate.yaml`](../examples/dealgate.yaml).

- **Field lists:** `objects.<name>.create|update|delete` set allow / approve / deny. `update` can
  instead hold field lists under `allow`, `approve` and `deny`.
- **Default:** anything not listed gets `default`, which is `deny` unless set to `approve`.
- **Rules:** `rules` compare values (`greaterThan`, `lessThan`, `equals`) and set `decision`
  to `approve` or `deny`. They can only make a decision stricter. Number rules apply to values
  that aren't numbers, to be safe.
- **Limit:** `limits.maxChangesPerRequest` holds larger requests for approval.
- **Combining:** the strictest decision wins: deny > approve > allow.

## Errors

| Class         | Codes                                                                                 | Thrown by                         |
| ------------- | ------------------------------------------------------------------------------------- | --------------------------------- |
| `PolicyError` | (lists `problems`)                                                                    | Loading or parsing the rules file |
| `CrmError`    | `not_found`, `unknown_object`                                                         | Connectors, `diffChange`          |
| `StoreError`  | `duplicate_request`, `snapshot_exists`, `newer_database`                              | `Store`                           |
| `GateError`   | `invalid_request`, `unknown_change`, `wrong_status`, `record_missing`, `edited_since` | `Gate`                            |

## Testing

- **Runner:** Vitest; tests in `test/` mirror `src/`.
- **Gate tests** use `MemoryConnector` with `demoRecords()` and `Store.inMemory()`.
- **File-based store tests** use a temp folder and close every store before cleanup, because
  Windows locks open files.
- **The SQLite warning test** runs in a fresh Node process, since the warning only prints once
  per process.
