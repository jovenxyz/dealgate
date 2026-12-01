# dealgate docs

This folder holds the project's working knowledge, so anyone (a person or a fresh Claude
session) can pick up the work without relying on anyone's memory.

## How the docs are organised

Each document has one job and one audience. When something changes, update the one place that
owns it and link to it from elsewhere, instead of copying it.

| Document                                   | Audience                      | Job                                                        | Changes                                           |
| ------------------------------------------ | ----------------------------- | ---------------------------------------------------------- | ------------------------------------------------- |
| [`../README.md`](../README.md)             | People using dealgate         | What it is, how to install and run it                      | When user-facing behaviour changes                |
| [`../CLAUDE.md`](../CLAUDE.md)             | Claude (loaded every session) | Working rules, commands, conventions, a map of these docs  | Rarely; keep it short                             |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Human contributors            | Setup, checks, branch/commit/PR process, how to add an ADR | When the process changes                          |
| [`architecture.md`](architecture.md)       | Anyone changing code          | Modules, data flow, statuses, as they exist now            | With any change to structure or flow              |
| [`roadmap.md`](roadmap.md)                 | Everyone                      | What's done, what's in progress, what's next               | With every step (each PR)                         |
| [`decisions/`](decisions/README.md)        | Anyone asking "why?"          | Architecture decision records (ADRs)                       | Add-only; see below                               |
| [`../CHANGELOG.md`](../CHANGELOG.md)       | People upgrading dealgate     | What changed in each version                               | With every user-facing change, under "Unreleased" |
| [`releasing.md`](releasing.md)             | The maintainer                | How a version gets to npm and GitHub                       | When the release process changes                  |
| [`../demo/README.md`](../demo/README.md)   | Anyone changing CLI output    | How the README's demo GIF is recorded                      | When the recording changes                        |

`../CLAUDE.local.md` is personal and machine-specific (accounts, shell quirks). It is
git-ignored and never committed.

## Rules for keeping docs right

- **Roadmap and architecture describe reality.** Mark anything not built yet as _planned_.
- **ADRs are history.** Once accepted, an ADR's decision isn't edited. To change a decision,
  write a new ADR that says which one it supersedes, and set the old one's status to
  `Superseded by NNNN`. Typos and broken links can be fixed in place.
- **One owner per fact.** Commands live in `CLAUDE.md` and `CONTRIBUTING.md`; the rules-file
  format lives in `examples/dealgate.yaml`; status lives in `roadmap.md`.
- **Docs change in the same pull request as the code they describe.**

## Starting a new session

1. `CLAUDE.md` loads automatically. It points here.
2. Read the **Now / Next** section of `roadmap.md`.
3. Use the `start-step` skill (`.claude/skills/start-step/`) to begin the next step.
