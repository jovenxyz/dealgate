# Changelog

All notable changes to dealgate are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Before 1.0, a minor release (0.x.0) can include
breaking changes; they're listed under "Changed" with what to do about them.

## [Unreleased]

## [0.3.0] - 2026-12-04

You can now settle changes when dealgate doesn't know whether they reached the CRM.

### Added

- **`dealgate resolve`** settles a change that may or may not have reached the CRM, because
  dealgate stopped while writing it or HubSpot never answered. It shows what the CRM has, and you
  say whether the change was applied. `dealgate pending` warns about these changes. (Changes that
  HubSpot never answered in 0.2.0 or earlier can't be settled this way.)
- The library adds `Gate.inspectStuck`, `Gate.resolve` and `Store.isStuck`.

## [0.2.0] - 2026-12-03

The rules file can now keep fields, such as personal details, away from agents.

### Added

- **Hidden fields:** list fields under `objects.<name>.hidden` in `dealgate.yaml` to keep them
  from agents. Agents can't read them, search by them or change them, and they're left out of
  every record and change the MCP server returns. Names match ignoring case. People still see
  them, and `dealgate check` lists them.
- The library exports `hiddenFields`, `isHiddenField` and `hideFields`.

### Changed

- When an approved change fails because the record changed since, the message no longer shows
  the values of hidden fields.
- `get_change_status` now reads the rules file, like the other tools, so a broken rules file
  stops it too.

## [0.1.0] - 2026-12-01

The first release. An AI agent can work a HubSpot account, or a made-up demo CRM, through
dealgate, and a person approves, rejects or undoes what it does.

### Added

- **Rules file** (`dealgate.yaml`): which objects and fields an agent may create, update or
  delete, value rules such as "deals over 10,000 need approval", and a limit on changes per
  request. Anything the file doesn't list is blocked by default.
- **Before/after diffs** for every change, leaving out fields that don't change.
- **Approvals:** risky changes wait for a person. Before applying an approved change,
  dealgate checks that nobody has edited the record since the agent asked.
- **Undo** for applied changes. An undone create deletes the record; an undone update restores
  the fields nobody has changed since; an undone delete re-creates the record from a saved copy.
- **Audit log** of who asked for, approved, rejected and undid each change. It's kept in a local
  SQLite file, and entries can't be edited or deleted.
- **MCP server** (`dealgate mcp`) with five tools for agents: `get_rules`, `get_record`,
  `search_records`, `propose_changes` and `get_change_status`. Agents can only read and change
  the objects the rules file lists, and can't approve anything themselves.
- **Command line** for people: `init`, `check`, `pending`, `show`, `approve`, `reject`, `undo`
  and `log`, with `--json` for scripts.
- **HubSpot**, through an access token in `HUBSPOT_TOKEN`. Retries never repeat a write that
  HubSpot may already have made.
- **Demo mode** (`dealgate init --demo`): a made-up CRM, to try everything without an account.
- **Library:** the same pieces (`Gate`, `Store`, `parsePolicy`, the connectors and
  `createMcpServer`) for use from TypeScript or JavaScript.

[Unreleased]: https://github.com/jovenxyz/dealgate/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/jovenxyz/dealgate/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/jovenxyz/dealgate/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/jovenxyz/dealgate/releases/tag/v0.1.0
