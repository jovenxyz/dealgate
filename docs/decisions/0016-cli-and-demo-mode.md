# 0016. The CLI, and a demo mode backed by a SQLite file

- Status: Accepted (being implemented in step 9)
- Date: 2026-11-30

## Context

People need a CLI to approve, reject and undo changes and read the log. Each CLI command is a
separate process, so the in-memory fake CRM (ADR 0008) would forget everything between commands.
The HubSpot connector doesn't exist until step 11.

## Decision

- **Demo mode:** `crm: demo` in `dealgate.yaml` uses a CRM stored in `.dealgate/demo-crm.db`,
  pre-filled with the demo data. The CLI and the MCP server share it, so anyone can try
  dealgate end to end without a HubSpot account. The README demo uses it, so no real customer
  data is shown.
- **CLI library:** **commander**. It's the standard Node CLI library, has no dependencies, and
  provides `--help` and argument errors.
- **Commands:**
  - `init`: write a starter `dealgate.yaml`
  - `check`: validate the rules file
  - `pending`: list waiting changes
  - `show <id>`: the before/after list and reasons
  - `approve <id>`
  - `reject <id> [--note]`
  - `undo <id>`
  - `log`: the audit log
- **Output:** human-readable by default; every command also accepts `--json` for scripts.
- **Who's acting:** the person's name in the audit log defaults to the computer's username, and
  `--as <name>` overrides it.

## Consequences

- Demo mode adds `demo` as an allowed value of `crm:` in the rules file.
- The OS username isn't proof of identity. It's a label for a local tool. Shared deployments
  will need real authentication later.
