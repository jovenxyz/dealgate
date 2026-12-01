# Roadmap

The living status of dealgate. Update it in every pull request that finishes or starts a step.

## Now / Next

- **Now:** step 12, the v0.1 release, is in review in
  [#12](https://github.com/jovenxyz/dealgate/pull/12). The decisions are in
  [ADR 0020](decisions/0020-npm-package-and-releases.md) (package, license, publishing) and
  [ADR 0021](decisions/0021-demo-gif.md) (demo GIF).
- **Next:** once step 12 is merged, release 0.1.0 with the `release` skill
  ([`releasing.md`](releasing.md)). The maintainer publishes to npm by hand, then Claude tags it
  and creates the GitHub release. After that, choose the first step after v0.1 from the list
  below.
- **Open questions:**
  - Run the live HubSpot test (`test/crm/hubspot.live.test.ts`) against a developer test
    account. It confirms that a service key can hold the write scopes dealgate needs.
  - The maintainer needs an npm account with two-factor authentication to publish.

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
| 10   | MCP server for agents                                   | ✅ Merged    | [#10](https://github.com/jovenxyz/dealgate/pull/10) |
| 11   | HubSpot connector                                       | ✅ Merged    | [#11](https://github.com/jovenxyz/dealgate/pull/11) |
| 12   | Docs, demo GIF, v0.1 on npm                             | 🔄 In review | [#12](https://github.com/jovenxyz/dealgate/pull/12) |

### Step 12: what was agreed

- **License:** Apache-2.0.
- **npm:** the package is prepared and checked in CI (`pnpm check:package`). The maintainer
  runs `pnpm publish` by hand.
- **Demo GIF:** recorded from a committed VHS script in Docker, with the demo CRM and a scripted
  agent.
- **Release:** version 0.1.0, `CHANGELOG.md`, and a git tag and GitHub release after
  publishing.

Earlier steps' decisions are in the ADRs, for example [0018](decisions/0018-hubspot-connector.md)
(HubSpot) and [0017](decisions/0017-mcp-server.md) (MCP server).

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
- Publishing from CI with npm trusted publishing and provenance (ADR 0020).
