# 0020. Publish to npm by hand, under Apache-2.0, with a checked package

- Status: Accepted
- Date: 2026-12-01

## Context

v0.1 works end to end, and people should be able to install it with `npm install -g dealgate`.
That needs a license, a decision on what goes into the package and which Node.js versions it
supports, and a way to publish that can't happen by accident. The name `dealgate` was free on
npm. ADR 0005 already settled on one package.

## Decision

- **License: Apache-2.0.** It's permissive, like MIT, and also grants patent rights and
  protects contributors, which matters to companies deciding whether to adopt a tool.
- **Package contents:** the compiled `dist/` without source maps, plus `README.md`, `LICENSE`
  and `CHANGELOG.md`. No source, tests, docs or local data.
- **Entry points:**
  - the `dealgate` command
  - the library, as ES modules with types, through `exports` (with `main` and `types` for
    older tools)
- **Node.js 22.13 or newer.** It's the first 22.x release with `node:sqlite` available without
  a flag. `engines` says so, and the CLI checks before loading anything else, so an older
  Node.js gets a plain message instead of a crash (`src/cli/node-version.ts`).
- **The build starts from an empty `dist/`,** so a file removed from `src/` can't stay in the
  package.
- **`pnpm check:package`** (`scripts/check-package.mjs`) packs dealgate the way publishing
  does, then installs the tarball into an empty folder. It checks the files, imports the
  library and runs the command. It also has an agent hold a change over MCP, then approves
  and undoes it. CI runs it on every pull request.
- **Publishing is done by hand by the maintainer,** from an up-to-date `main`. They run
  `pnpm publish` with npm's two-factor check. Claude never runs `npm login` or
  `npm publish`. There's no npm token in CI. The steps are in
  [`docs/releasing.md`](../releasing.md).
- **Versions** follow semver. Before 1.0, a minor release can break things, and the changelog
  says what to do. `CHANGELOG.md` follows Keep a Changelog. Each published version gets a git
  tag `vX.Y.Z` and a GitHub release with its changelog section, after it's on npm.

## Consequences

- A release has a few manual steps: publish, tag and GitHub release. A maintainer has to be
  around for each one.
- Packages aren't signed with npm provenance, which needs publishing from CI. Trusted
  publishing from GitHub Actions can replace the manual step later. That would need a new ADR.
- The package check installs dependencies from npm, so CI needs the network. This already
  holds for `pnpm install`.
- Every user-facing change should add a line under "Unreleased" in `CHANGELOG.md`.
