# 0002. TypeScript on Node 22, pnpm, Biome and Vitest

- Status: Accepted
- Date: 2026-11-27

## Context

The project needs a language with a strong ecosystem for CRM APIs and the MCP SDK, and tooling
that's fast and simple for a small team.

## Decision

- **TypeScript**, strict mode, ES modules (`module`/`moduleResolution`: `NodeNext`). TypeScript
  7 is what pnpm installed; it works with this setup.
- **Node 22** (`.nvmrc`, `engines.node >= 22`).
- **pnpm 10**, pinned via `packageManager` in `package.json`.
- **Biome** (pinned exactly) as the only linter and formatter: recommended rules, import
  sorting, 2-space indent, 100-character lines, double quotes. Chosen over ESLint + Prettier
  for one tool and one config file.
- **Vitest** for tests.
- `.gitattributes` stores text files with LF line endings on every OS.

## Consequences

- `pnpm lint` (Biome check) fails on any lint or formatting problem; `pnpm lint:fix` fixes most.
- Relative imports must end in `.js`.
- Biome rules shape some code: for example, no object keys named `then` (see ADR 0006).
