# dealgate

[![CI](https://github.com/jovenxyz/dealgate/actions/workflows/ci.yml/badge.svg)](https://github.com/jovenxyz/dealgate/actions/workflows/ci.yml)

**Let AI agents work your CRM, safely.**

dealgate sits between AI agents and your CRM. Every change an agent wants to make is checked against your rules, shown as a before/after diff, held for human approval when it's risky, and recorded so it can be undone.

> **Status:** early development. It works end to end with HubSpot and with a made-up demo CRM; v0.1 packaging is next.

## Planned for v0.1

- **One way in for agents:** an MCP server for Claude Code, Claude Desktop and other MCP apps
- **Policies:** a YAML file that says which objects and fields an agent may change
- **Dry runs:** every write shows its diff before it happens
- **Approvals:** risky writes wait for a person to approve them
- **Undo:** any change can be rolled back with one command
- **Audit log:** a record of which agent changed what, and when
- **Zero setup:** runs locally on SQLite with a single command

## Command line

People review and control changes with the `dealgate` command:

| Command                            | What it does                                                         |
| ---------------------------------- | -------------------------------------------------------------------- |
| `dealgate init [--demo]`           | Create a `dealgate.yaml` rules file and the `.dealgate/` data folder |
| `dealgate check`                   | Check the rules file for mistakes                                    |
| `dealgate pending`                 | List changes waiting for approval                                    |
| `dealgate show <id>`               | Show one change: before and after, the reasons, and its history      |
| `dealgate approve <id>...`         | Approve changes and write them to the CRM                            |
| `dealgate reject <id>... [--note]` | Reject changes; nothing is written                                   |
| `dealgate undo <id>...`            | Roll back applied changes                                            |
| `dealgate log`                     | Show the audit log                                                   |
| `dealgate mcp [--agent <name>]`    | Run the MCP server that agents connect to                            |

Every command except `mcp` takes `--json` for scripts. `approve`, `reject` and `undo` record your username in the audit log; use `--as <name>` to give another name.

`dealgate init --demo` sets up a made-up CRM with sample companies, contacts and deals, so you can try dealgate without a real CRM account. To use HubSpot, see [Connect HubSpot](#connect-hubspot).

## Connect an agent

dealgate isn't on npm yet. Build it first with `pnpm install && pnpm build`, then set up a project, for example with the demo CRM:

```sh
node /path/to/dealgate/dist/cli/bin.js init --demo --dir /path/to/your-project
```

Then point your agent's app at `dealgate mcp`, using absolute paths.

**Claude Code:**

```sh
claude mcp add dealgate -- node /path/to/dealgate/dist/cli/bin.js mcp --dir /path/to/your-project
```

**Claude Desktop**, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "dealgate": {
      "command": "node",
      "args": ["/path/to/dealgate/dist/cli/bin.js", "mcp", "--dir", "/path/to/your-project"]
    }
  }
}
```

The agent gets five tools: `get_rules`, `get_record`, `search_records`, `propose_changes` and `get_change_status`. It can only read, and propose changes to, the objects your rules file lists. It can't approve, reject or undo anything. You do that with the commands above, and the audit log shows which agent asked for what.

## Connect HubSpot

While you try dealgate out, use a free HubSpot developer test account, not your real one.

1. **Get an access token.** In HubSpot, create a [service key](https://developers.hubspot.com/blog/hubspot-service-keys-the-right-api-credential-for-data-integrations) with these scopes, for the objects your rules file lists:
   - `crm.objects.contacts.read` and `crm.objects.contacts.write` (likewise for `companies` and `deals`)
   - `crm.schemas.contacts.read` (likewise for `companies` and `deals`), so dealgate can save a whole record before deleting it

   HubSpot stopped allowing new private apps on October 26, 2026. A token from an existing private app works too. If a scope is missing, dealgate passes on HubSpot's message, which names it.
2. **Point the rules file at HubSpot.** Run `dealgate init`, which writes `crm: hubspot`, then edit `dealgate.yaml` to fit your CRM.
3. **Give dealgate the token** in the `HUBSPOT_TOKEN` environment variable, wherever dealgate runs. Never put it in `dealgate.yaml` or commit it.
   - **For CLI commands**, in your terminal: `export HUBSPOT_TOKEN=...`, or in PowerShell `$env:HUBSPOT_TOKEN = "..."`.
   - **For Claude Code:** `claude mcp add dealgate -e HUBSPOT_TOKEN=... -- node /path/to/dealgate/dist/cli/bin.js mcp --dir /path/to/your-project`
   - **For Claude Desktop:** add `"env": { "HUBSPOT_TOKEN": "..." }` next to `"args"`.

   Those apps keep the token in their own settings file, so treat that file as private.
4. **Check it:** `dealgate check` says if the token is missing.

How dealgate treats HubSpot:

- **Retries:** reads are retried when HubSpot is busy or has a hiccup. Writes are retried only when HubSpot says "too many requests". After any other failure, the change is marked failed with "check HubSpot before trying again", so a record is never created twice.
- **Deletes:** deleting a record archives it in HubSpot. Undoing a delete creates a new record, with a new ID, from the fields that can be written. Links to other records, such as a deal's company, aren't restored.

## Development

Requires Node.js 22 and pnpm 10.

```sh
pnpm install
pnpm test        # run the tests
pnpm typecheck   # check types without building
pnpm lint        # check linting and formatting (Biome)
pnpm lint:fix    # fix what Biome can fix automatically
pnpm build       # compile to dist/
```
