# dealgate: instructions for Claude

dealgate is a safety layer between AI agents and a CRM. Every write an agent asks for is checked
against a rules file (`dealgate.yaml`), shown as a before/after diff, applied, held for a person
to approve, or blocked, and logged so it can be undone. TypeScript library + CLI, HubSpot first.

This file is a map and a set of rules. Details live in `docs/`; read them when the task needs it.

## Start of every session

1. Read `docs/roadmap.md`, the **Now / Next** section. It says what's in progress and what's next.
2. Read `CLAUDE.local.md` if it exists. It holds machine-specific setup (git account, shell quirks).
3. Check `git status` and the current branch before changing anything.

## Working agreement

- Work on **one roadmap step at a time**.
- **Ask before building.** Propose the step's scope and list the open questions, each with a
  recommended pick. Wait for answers. Use the `start-step` skill.
- **One branch and one pull request per step.** Never commit to `main`.
- **The user reviews and merges. Claude never merges.**
- After a merge, sync `main` and delete the branch locally and on GitHub (`after-merge` skill).
- **Stop after opening each pull request** and report. Don't start the next step unasked.
- Prefer small, reviewable commits. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`,
  `ci:`, with an optional scope such as `feat(gate):`).

## Commands

Node 22 (`.nvmrc`) and pnpm 10 (`packageManager` in `package.json`).

```sh
pnpm install
pnpm test           # Vitest
pnpm typecheck      # tsc --noEmit
pnpm lint           # Biome check; fails on any problem
pnpm lint:fix       # Biome fixes what it can (formatting, import order)
pnpm build          # tsc to dist/
pnpm check:package  # pack, install in a temp folder and run it (slow; CI runs it too)
pnpm demo:record    # re-record docs/demo.gif in Docker (only when the output it shows changes)
```

All four checks (`lint`, `typecheck`, `test`, `build`) must pass before a pull request. Also
run `pnpm check:package` when packaging, `bin.ts` or `demo/agent.mjs` changes.
CI (`.github/workflows/ci.yml`) runs the same checks, plus `pnpm check:package`, on Ubuntu.

## Code conventions

- Strict TypeScript, ES modules. Relative imports end in `.js` (`import { x } from "./y.js"`).
- Biome formats: 2-space indent, 100-character lines, double quotes. Run `pnpm lint:fix`.
- Tests live in `test/`, mirroring `src/` (`src/gate/gate.ts` → `test/gate/gate.test.ts`).
- Messages people or agents read are plain language: say what happened and what to do next.
  Errors carry a `code` (`CrmError`, `GateError`, `StoreError`, `PolicyError`).
- **Untrusted keys** (agent input, CRM field names) can be `__proto__` or `constructor`:
  - look up with `Object.hasOwn`, or use a `Map`
  - build objects with `Object.fromEntries`, never `obj[key] = value`
- No object keys named `then` (Biome rejects them; objects with `then` look like promises).
- Store tests use `Store.inMemory()` unless the test is about files (much faster).
- Demo and test data are made up: `.example` email domains, 555-01xx phone numbers.
- Object and field names are the CRM's own (HubSpot internal names such as `dealstage`).

## Definition of done for a step

- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` all pass.
- [ ] New behaviour has tests, including the failure cases.
- [ ] `docs/roadmap.md` updated (status, PR link, Now / Next).
- [ ] User-facing changes have a line under "Unreleased" in `CHANGELOG.md`.
- [ ] Any new decision has an ADR in `docs/decisions/` (see `docs/decisions/README.md`).
- [ ] `docs/architecture.md` updated if modules or data flow changed.
- [ ] The PR description covers what, why, how to check it, and what's not included.

## Docs map

| When you need to…                             | Read                                           |
| --------------------------------------------- | ---------------------------------------------- |
| Know where the project stands and what's next | `docs/roadmap.md`                              |
| Understand modules, data flow, statuses       | `docs/architecture.md`                         |
| Know why something is the way it is           | `docs/decisions/` (start at its `README.md`)   |
| Follow the branch/commit/PR process           | `CONTRIBUTING.md`                              |
| Write the rules file                          | `examples/dealgate.yaml` (commented reference) |
| Publish a version to npm                      | `docs/releasing.md`                            |
| Re-record the README's demo GIF               | `demo/README.md`                               |
| See how docs are organised                    | `docs/README.md`                               |

## Skills (`.claude/skills/`)

- `start-step`: begin the next roadmap step: scope, questions, wait, then branch.
- `ship-step`: checks, roadmap/ADR updates, commit, push, PR, watch CI, stop.
- `after-merge`: confirm the merge, sync `main`, delete the branch.
- `release`: after a release PR is merged: the user publishes to npm, then tag and GitHub
  release. **Claude never runs `npm login` or `npm publish`.**

## Privacy

- Never commit secrets, tokens, personal emails, account names or machine paths.
- Machine-specific or personal setup goes in `CLAUDE.local.md`. It's git-ignored; never commit it.
- `.dealgate/` holds local data, including copies of CRM records. It's git-ignored.
