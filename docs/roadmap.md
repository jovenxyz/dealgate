# Roadmap

The living status of dealgate. Update it in every pull request that finishes or starts a step.

## Now / Next

- **Now:** the 0.3.0 release (steps 14 and 15) is in review in
  [#17](https://github.com/jovenxyz/dealgate/pull/17).
- **Next:** once it's merged, the maintainer publishes 0.3.0 to npm, then it gets a tag and a
  GitHub release ([releasing.md](releasing.md)). Then choose the next step from the list below.
- **Open questions:**
  - Run the live HubSpot test (`test/crm/hubspot.live.test.ts`) against a developer test
    account. It confirms that a service key can hold the write scopes dealgate needs.

## Releases

| Version | Date       | Links                                                                                                                             |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 0.2.0   | 2026-12-03 | [npm](https://www.npmjs.com/package/dealgate/v/0.2.0), [GitHub release](https://github.com/jovenxyz/dealgate/releases/tag/v0.2.0) |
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

| Step | What                                                  | Status    | PR                                                  |
| ---- | ----------------------------------------------------- | --------- | --------------------------------------------------- |
| 13   | Hidden fields: agents can't read, search by or change | ✅ Merged | [#13](https://github.com/jovenxyz/dealgate/pull/13) |
| 14   | Resolve changes stuck in `applying`                   | ✅ Merged | [#15](https://github.com/jovenxyz/dealgate/pull/15) |
| 15   | Resolve writes HubSpot never answered                 | ✅ Merged | [#16](https://github.com/jovenxyz/dealgate/pull/16) |

What was decided in each step is in the [ADRs](decisions/README.md).

### Still to choose from

- Pipedrive, then Salesforce connectors.
- Shared field names across CRMs (as aliases).
- Approving from a web page or Slack.
- A list of readable fields per object, as an alternative to `hidden` (ADR 0022).
- Per-agent rate limits.
- A shared team server, with real authentication.
- Dependabot for pinned actions and dependencies (ADR 0003).
- Publishing from CI with npm trusted publishing and provenance (ADR 0020).
