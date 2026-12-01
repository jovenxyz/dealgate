# Contributing to dealgate

Thanks for helping. This page covers setup, the checks, and how changes get in.

## Setup

You need Node.js 22 (see `.nvmrc`) and pnpm 10.

```sh
pnpm install
pnpm test
```

If you use VS Code, install the recommended Biome extension (`.vscode/extensions.json`); the
workspace formats on save.

## Checks

Run all four before opening a pull request. CI runs the same ones.

```sh
pnpm lint        # Biome: lint + formatting; fails on any problem
pnpm typecheck   # TypeScript
pnpm test        # Vitest
pnpm build       # compile to dist/
```

`pnpm lint:fix` fixes formatting and import order for you.

CI also runs `pnpm check:package`, which packs dealgate like a release, installs it into an
empty folder and tries it. Run it yourself if you change packaging, `src/cli/bin.ts` or
`demo/agent.mjs`.

## How work is organised

- Work follows [`docs/roadmap.md`](docs/roadmap.md), one step at a time.
- Agree on a step's scope and open questions before building it.
- Read [`docs/architecture.md`](docs/architecture.md) before changing code, and
  [`docs/decisions/`](docs/decisions/README.md) to see why things are the way they are.

## Branches

Never commit to `main`. Create a branch from an up-to-date `main`, named by type:

| Prefix   | For                          |
| -------- | ---------------------------- |
| `feat/`  | New behaviour                |
| `fix/`   | Bug fixes                    |
| `chore/` | Tooling, dependencies, setup |
| `docs/`  | Documentation only           |
| `ci/`    | CI workflows                 |

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/), with an optional scope:

```
feat(gate): hold the whole request when it's over the change limit
fix(store): close the database if setup fails
docs: add ADR 0016 for the CLI
```

- The first line says what changed. The body says why, and anything a reviewer should know.
- Keep commits focused. Split a schema change from the code that uses it.

## Pull requests

One pull request per roadmap step or fix. The description covers:

- **What** it does and **why**
- **Decisions** made, with links to new ADRs
- **How to check it:** commands, and what to look for
- **Not included:** what's left for later pull requests

Before asking for review:

- [ ] All four checks pass locally, and CI passes.
- [ ] New behaviour has tests, including failure cases.
- [ ] [`docs/roadmap.md`](docs/roadmap.md) is updated.
- [ ] User-facing changes have a line under "Unreleased" in [`CHANGELOG.md`](CHANGELOG.md).
- [ ] [`docs/architecture.md`](docs/architecture.md) is updated if modules or data flow changed.
- [ ] New decisions have an ADR in [`docs/decisions/`](docs/decisions/README.md).

The maintainer reviews and merges. After a merge, update your `main` and delete the branch.
Publishing a new version is in [`docs/releasing.md`](docs/releasing.md).

## Adding an ADR

See [`docs/decisions/README.md`](docs/decisions/README.md) for the template and numbering.
Accepted ADRs aren't rewritten. A changed decision gets a new ADR that supersedes the old one.

## Code style

- Strict TypeScript, ES modules. Relative imports end in `.js`.
- Tests go in `test/`, mirroring `src/`.
- Messages for people and agents are plain language: say what happened and what to do.
- Treat CRM field names and agent input as untrusted keys:
  - look them up with `Object.hasOwn` or a `Map`
  - build objects with `Object.fromEntries`
- Demo and test data are made up: `.example` emails, 555-01xx phone numbers.

## Security and privacy

- Never commit secrets, tokens or real customer data.
- `.dealgate/` holds local data, including copies of CRM records. It's git-ignored.
- Personal, machine-specific notes for Claude Code go in `CLAUDE.local.md`, which is also
  git-ignored.
