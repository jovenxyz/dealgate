# Roadmap

The living status of dealgate. Update it in every pull request that finishes or starts a step.

## Now / Next

- **Now:** step 13, hidden fields, is in review in
  [#13](https://github.com/jovenxyz/dealgate/pull/13). The decisions are in
  [ADR 0022](decisions/0022-hidden-fields.md).
- **Next:** once step 13 is merged, decide whether to release it as 0.2.0, then choose the
  next step from the list below.
- **Open questions:**
  - Run the live HubSpot test (`test/crm/hubspot.live.test.ts`) against a developer test
    account. It confirms that a service key can hold the write scopes dealgate needs.

## Releases

| Version | Date       | Links                                                                                                                             |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 0.1.0   | 2026-12-01 | [npm](https://www.npmjs.com/package/dealgate/v/0.1.0), [GitHub release](https://github.com/jovenxyz/dealgate/releases/tag/v0.1.0) |

## v0.1 steps

One pull request per step. The user reviews and merges each one.

| Step | What                                                    | Status    | PR                                                  |
| ---- | ------------------------------------------------------- | --------- | --------------------------------------------------- |
| 1    | Repo bootstrap: README on `main`                        | ✅ Done   | (direct first commit)                               |
| 2    | TypeScript project with pnpm and Vitest                 | ✅ Merged | [#1](https://github.com/jovenxyz/dealgate/pull/1)   |
| 3    | Biome for linting and formatting                        | ✅ Merged | [#2](https://github.com/jovenxyz/dealgate/pull/2)   |
| 4    | GitHub Actions CI                                       | ✅ Merged | [#3](https://github.com/jovenxyz/dealgate/pull/3)   |
| 5    | Rules file and policy engine                            | ✅ Merged | [#4](https://github.com/jovenxyz/dealgate/pull/4)   |
| 6    | CRM connector interface, fake CRM, before/after diffs   | ✅ Merged | [#5](https://github.com/jovenxyz/dealgate/pull/5)   |
| 7    | SQLite storage: requests, changes, snapshots, audit log | ✅ Merged | [#6](https://github.com/jovenxyz/dealgate/pull/6)   |
| 8    | The gate: propose, approve, reject, undo                | ✅ Merged | [#7](https://github.com/jovenxyz/dealgate/pull/7)   |
| —    | Docs and Claude Code workflow (this structure)          | ✅ Merged | [#8](https://github.com/jovenxyz/dealgate/pull/8)   |
| 9    | CLI for people, and demo mode                           | ✅ Merged | [#9](https://github.com/jovenxyz/dealgate/pull/9)   |
| 10   | MCP server for agents                                   | ✅ Merged | [#10](https://github.com/jovenxyz/dealgate/pull/10) |
| 11   | HubSpot connector                                       | ✅ Merged | [#11](https://github.com/jovenxyz/dealgate/pull/11) |
| 12   | Docs, demo GIF, v0.1 on npm                             | ✅ Merged | [#12](https://github.com/jovenxyz/dealgate/pull/12) |

### v0.1 is done when

Someone can connect a HubSpot test account and an agent in about 10 minutes and see a change
held, approved and undone. That flow is also the README demo.

## After v0.1

Steps are picked one at a time from the list below.

| Step | What                                                  | Status       | PR                                                  |
| ---- | ----------------------------------------------------- | ------------ | --------------------------------------------------- |
| 13   | Hidden fields: agents can't read, search by or change | 🔄 In review | [#13](https://github.com/jovenxyz/dealgate/pull/13) |

### Step 13: what was agreed

- **Rules file:** a per-object `hidden:` list. Every other field stays readable.
- **No writes:** agents can't change hidden fields either. A hidden field under `update.allow`
  or `update.approve` is a rules file error.
- **Asking by name** (in `get_record` fields or a `search_records` filter) is refused, with
  a message naming the fields.
- **Left out, not masked:** hidden fields are dropped from results, never shown as a
  placeholder.
- **Starter rules file:** a commented-out example; the demo and the GIF don't change.

Earlier steps' decisions are in the ADRs, for example [0020](decisions/0020-npm-package-and-releases.md)
(npm and releases) and [0017](decisions/0017-mcp-server.md) (MCP server).

### Still to choose from

- Pipedrive, then Salesforce connectors.
- Shared field names across CRMs (as aliases).
- Approving from a web page or Slack.
- A list of readable fields per object, as an alternative to `hidden` (ADR 0022).
- Per-agent rate limits.
- A shared team server, with real authentication.
- A command to resolve changes stuck in `applying` (ADR 0012).
- Dependabot for pinned actions and dependencies (ADR 0003).
- Publishing from CI with npm trusted publishing and provenance (ADR 0020).
