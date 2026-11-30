# 0009. Store data in SQLite with Node's built-in `node:sqlite`

- Status: Accepted
- Date: 2026-11-29

## Context

Pending changes, saved copies of records and the audit log must survive restarts and be shared
by the CLI and the MCP server. Setup must stay at zero (`npx dealgate`).

## Decision

- **Library:** use **`node:sqlite`** (built into Node 22), not `better-sqlite3`. That means no
  dependency and no native build.
- **The warning:** Node 22 marks `node:sqlite` experimental and prints a warning on load.
  `loadSqlite()` hides **only that warning, only while the module loads**. A test checks this
  in a fresh Node process.
- **Location:** `.dealgate/dealgate.db` in the project (`Store.openInProject`). The folder gets
  its own `.gitignore` (`*`), and `.dealgate/` is also in the repo's `.gitignore`.
  `Store.open(path)` accepts any other path.
- **Sharing:** WAL mode and a 5-second busy timeout let several processes share the file.
- **Durability:** SQLite's default safe setting is kept, so a power cut can't lose committed
  audit entries. Each write costs about 30 ms on Windows. Tests use `Store.inMemory()` unless
  they're about files.
- **Upgrades:** schema changes are numbered migrations tracked in `user_version`. A database
  from a newer dealgate is refused.

## Consequences

- If a later Node version changes `node:sqlite`, the store may need small updates.
- Copies of CRM records live on disk in `.dealgate/`, and must never be committed.
