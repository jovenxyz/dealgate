# 0017. The MCP server: five tools, reads limited by the rules, stdio only

- Status: Accepted
- Date: 2026-11-30

## Context

Agents need a way to use dealgate. MCP is how Claude Code, Claude Desktop and other agent apps
connect to tools. The server has to expose reads and writes without letting an agent get around
the rules, and it has to be easy to start locally (ADR 0001: zero setup).

## Decision

- **Command:** `dealgate mcp`, part of the same program as the CLI. It serves one project over
  **stdio only**; the agent's app starts it. No network server, because that would need logins.
  It refuses to start without a valid rules file, dealgate data, or a CRM it can reach.
- **SDK:** the official `@modelcontextprotocol/sdk`, with zod 4 schemas for tool inputs.
- **Five tools:**
  - `get_rules`
  - `get_record`
  - `search_records`
  - `propose_changes`: a list of creates, updates and deletes, with `dryRun` and `requestId`
  - `get_change_status`

  One `propose_changes` tool, not separate create, update and delete tools, so a call maps to one
  gate request with one decision (ADR 0011).
- **Agents can't approve, reject or undo.** There are no tools for it, so an agent can never
  approve its own change.
- **Reads are limited** to objects listed in the rules file, which keeps "blocked by default"
  consistent (ADR 0004). Hiding individual fields stays for after v0.1.
- **The agent's name** in the audit log is `--agent <name>`, or else the name the agent's app
  reports when it connects (for example `claude-code`).
- **Rules are re-read on every tool call.** Edits apply without a restart. A broken rules file
  makes calls fail instead of running on stale rules. A rules file that switches to a different
  CRM makes calls fail and asks for a restart.
- **Results:** a plain-language summary first, so the model can act on it; then the details as
  JSON text and as structured content. Problems are tool errors with plain messages.

## Consequences

- The agent name is a label, not proof of identity, like the CLI's username (ADR 0016).
- One server serves one project. Several projects need several servers.
- The library's public exports now include the MCP server, so loading the package loads the MCP
  SDK.
- Field names an agent sends are checked by zod before they reach the gate; a field named
  `__proto__` is dropped there.
