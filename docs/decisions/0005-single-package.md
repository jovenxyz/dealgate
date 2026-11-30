# 0005. One npm package, organised by folders

- Status: Accepted
- Date: 2026-11-28

## Context

A monorepo with several packages (core, connectors, CLI, MCP server) adds build and release
work. v0.1 is small, and `npx dealgate` should just work.

## Decision

Keep a single package. Organise code by folder under `src/`:

- `policy/`
- `crm/`
- `store/`
- `gate/`
- `cli/` (planned)
- `mcp/` (planned)

`src/index.ts` is the public library entry point.

## Consequences

- One build, one version, one `package.json`.
- If the package grows (for example, many CRM connectors with heavy SDKs), it can be split
  later.
