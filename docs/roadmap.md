# Roadmap

The living status of dealgate. Update it in every pull request that finishes or starts a step.

## Now / Next

- **Now:** step 9, the CLI and demo mode, on branch `feat/cli`. The decisions are in
  [ADR 0016](decisions/0016-cli-and-demo-mode.md).
- **Next:** step 10, the MCP server for agents. Its open questions haven't been asked yet; use
  the `start-step` skill.
- **Open questions:** none outstanding.

## v0.1 steps

One pull request per step. The user reviews and merges each one.

| Step | What                                                    | Status         | PR                                                |
| ---- | ------------------------------------------------------- | -------------- | ------------------------------------------------- |
| 1    | Repo bootstrap: README on `main`                        | ✅ Done        | (direct first commit)                             |
| 2    | TypeScript project with pnpm and Vitest                 | ✅ Merged      | [#1](https://github.com/jovenxyz/dealgate/pull/1) |
| 3    | Biome for linting and formatting                        | ✅ Merged      | [#2](https://github.com/jovenxyz/dealgate/pull/2) |
| 4    | GitHub Actions CI                                       | ✅ Merged      | [#3](https://github.com/jovenxyz/dealgate/pull/3) |
| 5    | Rules file and policy engine                            | ✅ Merged      | [#4](https://github.com/jovenxyz/dealgate/pull/4) |
| 6    | CRM connector interface, fake CRM, before/after diffs   | ✅ Merged      | [#5](https://github.com/jovenxyz/dealgate/pull/5) |
| 7    | SQLite storage: requests, changes, snapshots, audit log | ✅ Merged      | [#6](https://github.com/jovenxyz/dealgate/pull/6) |
| 8    | The gate: propose, approve, reject, undo                | ✅ Merged      | [#7](https://github.com/jovenxyz/dealgate/pull/7) |
| —    | Docs and Claude Code workflow (this structure)          | 🔄 In review   | `docs/claude-workflow`                            |
| 9    | CLI for people, and demo mode                           | 🔄 In progress | `feat/cli`                                        |
| 10   | MCP server for agents                                   | ⏳ Planned     |                                                   |
| 11   | HubSpot connector                                       | ⏳ Planned     |                                                   |
| 12   | Docs, demo GIF, v0.1 on npm                             | ⏳ Planned     |                                                   |

### Step 9: what was agreed

- **Demo mode:** `crm: demo` in `dealgate.yaml`, backed by `.dealgate/demo-crm.db` and
  pre-filled with the demo data. The CLI and the MCP server share it.
- **Library:** commander.
- **Commands:**
  - `init`: write a starter `dealgate.yaml`
  - `check`: validate the rules file
  - `pending`: list waiting changes
  - `show <id>`: the before/after list and reasons
  - `approve <id>`
  - `reject <id> [--note]`
  - `undo <id>`
  - `log`: the audit log
- **Output:** every command accepts `--json`.
- **Who's acting:** the computer's username by default, `--as <name>` to override.

### v0.1 is done when

Someone can connect a HubSpot test account and an agent in about 10 minutes and see a change
held, approved and undone. That flow is also the README demo.

## After v0.1

- Pipedrive, then Salesforce connectors.
- Shared field names across CRMs (as aliases).
- Approving from a web page or Slack.
- Hiding sensitive fields from agents on reads.
- Per-agent rate limits.
- A shared team server, with real authentication.
- A command to resolve changes stuck in `applying` (ADR 0012).
- Dependabot for pinned actions and dependencies (ADR 0003).
