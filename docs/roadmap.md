# Roadmap

The living status of dealgate. Update it in every pull request that finishes or starts a step.

## Now / Next

- **Now:** step 10, the MCP server for agents, is in review in [#10](https://github.com/jovenxyz/dealgate/pull/10). The
  decisions are in [ADR 0017](decisions/0017-mcp-server.md).
- **Next:** step 11, the HubSpot connector. Its open questions haven't been asked yet; use the
  `start-step` skill once step 10 is merged.
- **Open questions:** none outstanding.

## v0.1 steps

One pull request per step. The user reviews and merges each one.

| Step | What                                                    | Status       | PR                                                  |
| ---- | ------------------------------------------------------- | ------------ | --------------------------------------------------- |
| 1    | Repo bootstrap: README on `main`                        | ✅ Done      | (direct first commit)                               |
| 2    | TypeScript project with pnpm and Vitest                 | ✅ Merged    | [#1](https://github.com/jovenxyz/dealgate/pull/1)   |
| 3    | Biome for linting and formatting                        | ✅ Merged    | [#2](https://github.com/jovenxyz/dealgate/pull/2)   |
| 4    | GitHub Actions CI                                       | ✅ Merged    | [#3](https://github.com/jovenxyz/dealgate/pull/3)   |
| 5    | Rules file and policy engine                            | ✅ Merged    | [#4](https://github.com/jovenxyz/dealgate/pull/4)   |
| 6    | CRM connector interface, fake CRM, before/after diffs   | ✅ Merged    | [#5](https://github.com/jovenxyz/dealgate/pull/5)   |
| 7    | SQLite storage: requests, changes, snapshots, audit log | ✅ Merged    | [#6](https://github.com/jovenxyz/dealgate/pull/6)   |
| 8    | The gate: propose, approve, reject, undo                | ✅ Merged    | [#7](https://github.com/jovenxyz/dealgate/pull/7)   |
| —    | Docs and Claude Code workflow (this structure)          | ✅ Merged    | [#8](https://github.com/jovenxyz/dealgate/pull/8)   |
| 9    | CLI for people, and demo mode                           | ✅ Merged    | [#9](https://github.com/jovenxyz/dealgate/pull/9)   |
| 10   | MCP server for agents                                   | 🔄 In review | [#10](https://github.com/jovenxyz/dealgate/pull/10) |
| 11   | HubSpot connector                                       | ⏳ Planned   |                                                     |
| 12   | Docs, demo GIF, v0.1 on npm                             | ⏳ Planned   |                                                     |

### Step 10: what was agreed

- **Tools:** `get_rules`, `get_record`, `search_records`, `propose_changes` (with `dryRun` and
  `requestId`), `get_change_status`. Agents can't approve, reject or undo.
- **Reads:** only objects listed in the rules file.
- **Agent name:** `--agent <name>`, or else the name the agent's app reports.
- **How it runs:** `dealgate mcp`, over stdio only.

Step 9's decisions are in [ADR 0016](decisions/0016-cli-and-demo-mode.md).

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
