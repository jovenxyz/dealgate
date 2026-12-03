# Architecture

How dealgate is built today. Parts that don't exist yet are marked **planned**. For why things
are this way, see [`decisions/`](decisions/README.md).

## The big picture

```
 AI agent (Claude Code, …)            person (sales ops, manager)
    │ MCP over stdio                      │ dealgate approve / reject / undo
    ▼                                     ▼
 MCP server (src/mcp)                  CLI (src/cli)
    │ propose changes, read records       │
    ▼                                     ▼
 ┌──────────────────────────── Gate (src/gate) ───────────────────────────┐
 │ read record ─► diff ─► check rules ─► apply / hold / block ─► audit    │
 └────┬──────────────┬─────────────────┬───────────────────────┬──────────┘
      │              │                 │                       │
 CRM connector    diff.ts       policy engine            Store (SQLite)
 (src/crm)                      (src/policy)             (src/store)
      │                                                  requests, changes,
      ▼                                                  snapshots, audit log
 CRM: HubSpot (CRM API v3), or the demo file (.dealgate/demo-crm.db)
```

Everything is one npm package (see ADR 0005). The CLI and the MCP server are thin front ends on
the gate. They share one project folder (`dealgate.yaml` plus `.dealgate/`), so a change an agent
proposes through MCP shows up in `dealgate pending`.

## Modules

| Path                      | What it does                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/change.ts`           | `Change` (create / update / delete) and `FieldValue` types.                                     |
| `src/text.ts`             | Plain-language wording shared by the CLI and the MCP server.                                    |
| `src/policy/schema.ts`    | Zod schema for `dealgate.yaml`; fills in defaults.                                              |
| `src/policy/load.ts`      | `parsePolicy`, `loadPolicy`; `PolicyError` lists every problem with its location.               |
| `src/policy/evaluate.ts`  | `evaluateChange`, `evaluateChanges`, `strictest`: allow / approve / deny with reasons.          |
| `src/policy/hidden.ts`    | `hiddenFields`, `isHiddenField`, `hideFields`: fields agents can't see (names ignore case).     |
| `src/diff.ts`             | `diffChange` builds before/after per field and drops unchanged fields; `sameValue`.             |
| `src/crm/connector.ts`    | `Connector` interface (`get`, `search`, `create`, `update`, `delete`), `CrmRecord`, `CrmError`. |
| `src/crm/memory.ts`       | `MemoryConnector`: fake CRM in memory, for tests.                                               |
| `src/crm/demo.ts`         | `DemoConnector`: the same behaviour, kept in `.dealgate/demo-crm.db` (`crm: demo`).             |
| `src/crm/hubspot.ts`      | `HubSpotConnector`: HubSpot's CRM API v3 over `fetch`, with an access token (`crm: hubspot`).   |
| `src/crm/values.ts`       | Stores values as text like HubSpot; orders record IDs. Shared by both fakes.                    |
| `src/crm/demo-data.ts`    | `demoRecords()`: made-up companies, contacts, deals.                                            |
| `src/store/sqlite.ts`     | `loadSqlite()`: loads `node:sqlite`, hiding only its experimental warning.                      |
| `src/store/migrations.ts` | Numbered schema migrations, tracked in SQLite's `user_version`.                                 |
| `src/store/store.ts`      | `Store`: requests, changes, snapshots, audit log; `StoreError`.                                 |
| `src/gate/gate.ts`        | `Gate`: `propose`, `approve`, `reject`, `undo`, `inspectStuck`, `resolve`; `GateError`.         |
| `src/cli/run.ts`          | `runCli()`: the `dealgate` commands (commander).                                                |
| `src/cli/context.ts`      | Finds the project's files and opens the rules, store, CRM and gate; `CliError`.                 |
| `src/cli/format.ts`       | Tables, times and values for the terminal.                                                      |
| `src/cli/templates.ts`    | The rules file `dealgate init` writes (same as `examples/dealgate.yaml`).                       |
| `src/cli/bin.ts`          | The executable: checks the Node.js version, then runs with the real terminal and OS username.   |
| `src/cli/node-version.ts` | `nodeVersionProblem()`: a plain message if Node.js is older than 22.13.                         |
| `src/mcp/server.ts`       | `createMcpServer()`: the five tools agents call.                                                |
| `src/mcp/describe.ts`     | Plain-language summaries of the rules and of tool results, for the model.                       |
| `src/index.ts`            | Public exports.                                                                                 |

Outside `src/`:

| Path                        | What it does                                                                    |
| --------------------------- | ------------------------------------------------------------------------------- |
| `scripts/check-package.mjs` | `pnpm check:package`: packs dealgate, installs it in a temp folder and runs it. |
| `scripts/record-demo.mjs`   | `pnpm demo:record`: records `docs/demo.gif` from `demo/demo.tape` in Docker.    |
| `demo/agent.mjs`            | A scripted stand-in for an agent: proposes changes to `dealgate mcp` over MCP.  |

## The npm package

ADR 0020 has the reasons.

- **Contents:** `dist/` (compiled JavaScript and type declarations, no source maps),
  `README.md`, `LICENSE` and `CHANGELOG.md`. `pnpm build` empties `dist/` first.
- **Entry points:** the `dealgate` command (`dist/cli/bin.js`), and the library
  (`dist/index.js`, ES modules only) through `exports`.
- **Node.js 22.13 or newer**, in `engines`. `bin.ts` checks the version before loading the
  rest of the CLI, which needs `node:sqlite`.
- **Version:** read from `package.json` at runtime, for `--version` and for the MCP server's
  name and version.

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
9. **Apply** each `applying` change in order: check it's still `applying`, save a snapshot of
   the record, write to the CRM, then mark it `applied` (audit `applied`) or `failed` with the
   error (audit `failed`).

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
never written twice. A change that stays there for 5 minutes is stuck: dealgate stopped partway,
and a person settles it with `resolve`, as `applied` or `failed`.

A `failed` change can become `applied` the same way, if its write started and the CRM didn't clearly
refuse it. The audit log's `failed` entry then has `mayBeApplied: true` (ADR 0024).

## Approve, reject, undo, resolve

- **approve(id, actor):** claims the change (`pending` → `applying`), then reads the record
  again. If any field no longer has the "before" value it had when the agent asked, nothing is
  written and the change is `failed` with a message naming the fields. It shows their values,
  except for hidden fields, because agents can read it. Otherwise it applies the change as above.
- **reject(id, actor, note?):** `pending` → `rejected`. The note goes in the audit entry.
- **undo(id, actor):** only for `applied` changes.
  - update: restores each field that still holds dealgate's value; fields edited since are
    skipped and reported
  - create: deletes the record, unless someone edited it since (then it refuses)
  - delete: re-creates the record from the snapshot; the CRM gives it a **new ID**

  Then `applied` → `undone`, with an `undone` audit entry.

- **resolve(id, actor, resolution):** only for stuck changes (`Store.isStuck`; ADRs 0023 and
  0024). Records whether the change reached the CRM, as a person says, and writes nothing to the
  CRM. `inspectStuck(id)` shows what the CRM has, to help them decide.

Acting on a change in the wrong status throws `GateError` (`wrong_status`) with a plain message,
for example "Change 1 is already applied, so it can't be approved."

## The CLI (`src/cli`)

Commands: `init [--demo]`, `check`, `pending`, `show`, `approve`, `reject`, `undo`, `resolve`,
`log`, `mcp`. Details are in the README and ADR 0016.

- **Project files:** `--dir` (default: the current folder), `--rules` (default
  `<dir>/dealgate.yaml`) and `--db` (default `<dir>/.dealgate/dealgate.db`). They work before or
  after the command name. The demo CRM lives next to the database.
- **No stray databases:** every command except `init` refuses to run where there's no dealgate
  data.
- **No CRM, no claim:** `approve`, `undo`, `mcp` and `resolve` (except with `--failed`) refuse up
  front when they can't reach the CRM (for HubSpot: no `HUBSPOT_TOKEN`), so a change is never
  claimed and then failed for that reason. `reject`, `pending`, `show` and `log` don't need a CRM.
- **Output:** plain text, or JSON with `--json`. Errors go to stderr with exit code 1.

## The MCP server (`src/mcp`)

`dealgate mcp` serves one project over stdio; the agent's app (Claude Code, Claude Desktop)
starts it. Details are in ADR 0017.

| Tool                | What it does                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `get_rules`         | What the agent may read and change, in plain words, plus the rules as JSON.              |
| `get_record`        | One record, optionally only some fields.                                                 |
| `search_records`    | Records matching exact field values, up to 100.                                          |
| `propose_changes`   | A request of creates, updates and deletes through `Gate.propose`; `dryRun`, `requestId`. |
| `get_change_status` | Where each change is now (waiting, applied, rejected, failed, undone).                   |

- **Reads and proposals** are limited to objects listed in the rules file (ADRs 0017 and 0019). A
  proposal for an unlisted object is refused before anything is read, because its result would
  show the record's current values.
- **Hidden fields** (ADR 0022) are left out of every record and change the server returns.
  Asking to read one, search by one or set one is refused before anything is read.
- **Rules are re-read on every call**, so edits apply without a restart and a broken rules file
  stops writes. If the file names a different CRM from the one the server started with, every
  call fails and asks for a restart.
- **The agent's name** in the audit log is `--agent`, or else the name its app reports.
- **Agents can't approve, reject, undo or resolve.** Those are people's actions, in the CLI.
- **Results:** a plain summary first, then the details as JSON text and as structured content.
  Problems are tool errors with a plain message, never crashes.
- **stdout carries the protocol**, so the server writes status only to stderr.

## HubSpot (`src/crm/hubspot.ts`)

`HubSpotConnector` uses HubSpot's CRM API v3 with an access token from `HUBSPOT_TOKEN` (ADR 0018).

| Connector call       | HubSpot request                                                          |
| -------------------- | ------------------------------------------------------------------------ |
| `get` with fields    | `GET /crm/v3/objects/{type}/{id}?properties=…`                           |
| `get` without fields | `GET /crm/v3/properties/{type}` (once, cached), then `POST …/batch/read` |
| `search`             | `POST /crm/v3/objects/{type}/search` (`EQ`, `NOT_HAS_PROPERTY`)          |
| `create`             | `POST /crm/v3/objects/{type}`                                            |
| `update`             | `PATCH /crm/v3/objects/{type}/{id}` (an empty string clears a field)     |
| `delete`             | `DELETE /crm/v3/objects/{type}/{id}` (HubSpot archives the record)       |

- **Retries:** reads after 429, server errors and network problems; writes only after 429.
  Up to 3 tries, waiting as `Retry-After` says (at most 10 seconds) or 1 then 2 seconds.
- **Whole records** are the writable properties only, so undoing a delete can re-create them.
- **Safe URLs:** object types, IDs and property names must match `[A-Za-z0-9_-]+`.
- **Timeouts:** 30 seconds per request.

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
  server) share the file. The demo CRM file works the same way.
- **Transactions:** `Store.transaction()` uses `BEGIN IMMEDIATE` and refuses async callbacks.
- **Status changes:** `setStatus` only moves a change from expected statuses (compare-and-set).

Audit events: `proposed`, `approved`, `rejected`, `applied`, `failed`, `undone`.

## The rules file

`dealgate.yaml`, validated by `src/policy/schema.ts`. The commented reference is
[`examples/dealgate.yaml`](../examples/dealgate.yaml).

- **CRM:** `crm: hubspot` or `crm: demo`.
- **Field lists:** `objects.<name>.create|update|delete` set allow / approve / deny. `update` can
  instead hold field lists under `allow`, `approve` and `deny`.
- **Hidden fields:** `objects.<name>.hidden` lists fields agents can't read, search by or
  change. They can't also be under `update.allow` or `update.approve`.
- **Default:** anything not listed gets `default`, which is `deny` unless set to `approve`.
- **Rules:** `rules` compare values (`greaterThan`, `lessThan`, `equals`) and set `decision`
  to `approve` or `deny`. They can only make a decision stricter. Number rules apply to values
  that aren't numbers, to be safe.
- **Limit:** `limits.maxChangesPerRequest` holds larger requests for approval.
- **Combining:** the strictest decision wins: deny > approve > allow.

## Errors

| Class         | Codes                                                                                                 | Thrown by                         |
| ------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------- |
| `PolicyError` | (lists `problems`)                                                                                    | Loading or parsing the rules file |
| `CrmError`    | `not_found`, `unknown_object`, `unauthorized`, `forbidden`, `rejected`, `rate_limited`, `unavailable` | Connectors, `diffChange`          |
| `StoreError`  | `duplicate_request`, `snapshot_exists`, `newer_database`                                              | `Store`                           |
| `GateError`   | `invalid_request`, `unknown_change`, `wrong_status`, `record_missing`, `edited_since`                 | `Gate`                            |
| `CliError`    | (message only)                                                                                        | The CLI                           |

The CLI prints these as plain messages; the MCP server returns them as tool errors.

## Testing

- **Runner:** Vitest; tests in `test/` mirror `src/`.
- **Gate tests** use `MemoryConnector` with `demoRecords()` and `Store.inMemory()`.
- **File-based store tests** use a temp folder and close every store before cleanup, because
  Windows locks open files.
- **The SQLite warning test** runs in a fresh Node process, since the warning only prints once
  per process.
- **CLI tests** call `runCli()` with a recording `CliIo` in a temp folder. Creating a project's
  databases is slow on Windows, so each kind of project is created once and copied per test.
- **HubSpot tests** use a fake HubSpot (`test/crm/fake-hubspot.ts`) passed in as `fetch`. A live
  test runs only when `HUBSPOT_TOKEN` is set.
- **The package check** (`pnpm check:package`, also in CI) tests the packed package, not the
  source: its files, the library import, `dealgate --version`, and an agent's change held over
  MCP, approved and undone.
- **MCP tests** connect the SDK's `Client` to the server over `InMemoryTransport`. The
  `dealgate mcp` test passes that transport through `CliIo.mcpTransport`.
