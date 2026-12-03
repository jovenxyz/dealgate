# dealgate

[![CI](https://github.com/jovenxyz/dealgate/actions/workflows/ci.yml/badge.svg)](https://github.com/jovenxyz/dealgate/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dealgate)](https://www.npmjs.com/package/dealgate)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

**Let AI agents work your CRM, safely.**

dealgate sits between AI agents and your CRM. Every change an agent wants to make is checked against your rules, shown as a before/after diff, held for a person to approve when it's risky, and recorded so it can be undone.

![An agent asks dealgate for two changes: one is applied and one waits for approval. A request to mark a deal as won is blocked. A person then reviews the held change, approves it, undoes it, and reads the audit log.](docs/demo.gif)

<sub>The agent here is a scripted stand-in for Claude ([`demo/agent.mjs`](demo/agent.mjs)) that talks to dealgate over MCP. The CRM is the made-up demo one.</sub>

> **Status:** early (0.x). It works with HubSpot, and with a made-up demo CRM for trying it out. Expect changes before 1.0; the [changelog](CHANGELOG.md) lists them.

## What it does

- **One way in for agents:** an MCP server for Claude Code, Claude Desktop and other MCP apps
- **Rules:** a YAML file says which objects and fields an agent may change, and which changes need a person
- **Hidden fields:** keep fields such as personal details away from agents completely
- **Dry runs:** an agent can see what a change would do before asking for it
- **Approvals:** risky changes wait until a person approves them
- **Undo:** roll back an applied change with one command
- **Audit log:** which agent asked for what, who approved it, and when
- **Runs locally:** one command, with its data in a local SQLite file; no server or sign-up

## Quick start

You need Node.js 22.13 or newer, and an MCP app such as Claude Code. This uses the made-up demo CRM, so nothing real is touched.

1. **Install dealgate:**

   ```sh
   npm install -g dealgate
   ```

2. **Make a project** with a rules file and the demo CRM:

   ```sh
   mkdir my-crm && cd my-crm
   dealgate init --demo
   ```

3. **Connect Claude Code** to it, from the same folder:

   ```sh
   claude mcp add dealgate -- dealgate mcp --dir "$PWD"
   ```

4. **Ask Claude for some changes**, for example: _"Daniel Okafor's new phone number is +1 303 555 0142, and the Bluepeak pilot deal is now worth 18,500."_ dealgate applies the phone number straight away and holds the deal, because the rules say deals over 10,000 need a person.

5. **Review what's waiting**, then approve it, and undo it if you change your mind:

   ```sh
   dealgate pending
   dealgate show <id>
   dealgate approve <id>
   dealgate undo <id>
   dealgate log
   ```

To change what agents may do, edit `dealgate.yaml`; [`examples/dealgate.yaml`](examples/dealgate.yaml) explains every setting. When you're ready for real data, [connect HubSpot](#connect-hubspot).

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
| `dealgate resolve <id>`            | Settle a change that may or may not have reached the CRM             |
| `dealgate log`                     | Show the audit log                                                   |
| `dealgate mcp [--agent <name>]`    | Run the MCP server that agents connect to                            |

Every command works on the project in the current folder, or the one `--dir` names. Every command except `mcp` takes `--json` for scripts. `approve`, `reject`, `undo` and `resolve` record your username in the audit log; use `--as <name>` to give another name.

## Connect an agent

Point your agent's app at `dealgate mcp`, with the absolute path to your project.

**Claude Code:**

```sh
claude mcp add dealgate -- dealgate mcp --dir /path/to/your-project
```

**Claude Desktop**, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "dealgate": {
      "command": "dealgate",
      "args": ["mcp", "--dir", "/path/to/your-project"]
    }
  }
}
```

On Windows, if the app can't start `dealgate`, run it through `cmd`. For Claude Code, put `cmd /c` before `dealgate`. In Claude Desktop's settings, use `"command": "cmd"` and put `"/c", "dealgate"` at the start of `"args"`.

The agent gets five tools: `get_rules`, `get_record`, `search_records`, `propose_changes` and `get_change_status`. It can only read, and propose changes to, the objects your rules file lists. Fields you list under `hidden` for an object are kept from it completely: it can't read them, search by them or change them. It can't approve, reject or undo anything. You do that with the commands above, and the audit log shows which agent asked for what.

## Connect HubSpot

While you try dealgate out, use a free HubSpot developer test account, not your real one.

1. **Get an access token.** In HubSpot, create a [service key](https://developers.hubspot.com/blog/hubspot-service-keys-the-right-api-credential-for-data-integrations) with these scopes, for the objects your rules file lists:
   - `crm.objects.contacts.read` and `crm.objects.contacts.write` (likewise for `companies` and `deals`)
   - `crm.schemas.contacts.read` (likewise for `companies` and `deals`), so dealgate can save a whole record before deleting it

   HubSpot stopped allowing new private apps on October 26, 2026. A token from an existing private app works too. If a scope is missing, dealgate passes on HubSpot's message, which names it.
2. **Point the rules file at HubSpot.** Run `dealgate init`, which writes `crm: hubspot`, then edit `dealgate.yaml` to fit your CRM.
3. **Give dealgate the token** in the `HUBSPOT_TOKEN` environment variable, wherever dealgate runs. Never put it in `dealgate.yaml` or commit it.
   - **For CLI commands**, in your terminal: `export HUBSPOT_TOKEN=...`, or in PowerShell `$env:HUBSPOT_TOKEN = "..."`.
   - **For Claude Code:** `claude mcp add dealgate -e HUBSPOT_TOKEN=... -- dealgate mcp --dir /path/to/your-project`
   - **For Claude Desktop:** add `"env": { "HUBSPOT_TOKEN": "..." }` next to `"args"`.

   Those apps keep the token in their own settings file, so treat that file as private.
4. **Check it:** `dealgate check` says if the token is missing.

How dealgate treats HubSpot:

- **Retries:** reads are retried when HubSpot is busy or has a hiccup. Writes are retried only when HubSpot says "too many requests". After any other failure, the change is marked failed with "check HubSpot before trying again", so a record is never created twice. If HubSpot may have made the change anyway, `dealgate resolve` settles it.
- **Deletes:** deleting a record archives it in HubSpot. Undoing a delete creates a new record, with a new ID, from the fields that can be written. Links to other records, such as a deal's company, aren't restored.

## Use it from code

The pieces behind the CLI and the MCP server are also a library (ES modules, with TypeScript types):

```ts
import { readFileSync } from "node:fs";
import { Gate, MemoryConnector, Store, demoRecords, parsePolicy } from "dealgate";

const gate = new Gate({
  policy: parsePolicy(readFileSync("dealgate.yaml", "utf8")),
  connector: new MemoryConnector({ records: demoRecords() }),
  store: Store.inMemory(),
});

const result = await gate.propose({
  agent: "my-agent",
  changes: [{ action: "update", object: "deals", recordId: "302", fields: { amount: 18500 } }],
});
console.log(result.changes[0]?.status); // "pending": it waits for a person
```

[`docs/architecture.md`](docs/architecture.md) explains how the pieces fit together.

## Development

Requires Node.js 22 and pnpm 10.

```sh
pnpm install
pnpm test            # run the tests
pnpm typecheck       # check types without building
pnpm lint            # check linting and formatting (Biome)
pnpm lint:fix        # fix what Biome can fix automatically
pnpm build           # compile to dist/
pnpm check:package   # pack the npm package, install it in a temp folder and try it
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains how changes get in. [`demo/`](demo/README.md) explains how the GIF above is made.

## License

[Apache-2.0](LICENSE)
