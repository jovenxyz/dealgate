#!/usr/bin/env node
// A scripted stand-in for an AI agent, for the demo GIF and the package check.
//
// It starts `dealgate mcp` in the current folder and talks to it over MCP, the way Claude Code
// does. Then it proposes the updates given on its command line and prints dealgate's reply:
//
//   node agent.mjs deals/302 amount=18500 contacts/102 "phone=+1 303 555 0142"
//
// It runs `dealgate` from PATH, or `node $DEALGATE_BIN` when DEALGATE_BIN is set.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const usage =
  'Usage: agent.mjs <object>/<id> <field>=<value>... (for example: deals/302 "amount=18500")';

/** Turns `deals/302 amount=18500 ...` into update changes for propose_changes. */
function parseChanges(args) {
  const records = [];
  for (const arg of args) {
    const equals = arg.indexOf("=");
    if (equals === -1) {
      const [object, recordId, ...rest] = arg.split("/");
      if (!object || !recordId || rest.length > 0) {
        throw new Error(`"${arg}" isn't a record. Name one as object/id, such as deals/302.`);
      }
      records.push({ object, recordId, entries: [] });
    } else {
      const record = records.at(-1);
      if (record === undefined) {
        throw new Error(`Name a record, such as deals/302, before "${arg}".`);
      }
      record.entries.push([arg.slice(0, equals), arg.slice(equals + 1)]);
    }
  }
  if (records.length === 0) throw new Error(usage);

  return records.map(({ object, recordId, entries }) => {
    if (entries.length === 0)
      throw new Error(`Give at least one field=value for ${object}/${recordId}.`);
    // Object.fromEntries, so a field named __proto__ stays an ordinary field.
    return { action: "update", object, recordId, fields: Object.fromEntries(entries) };
  });
}

async function main() {
  const changes = parseChanges(process.argv.slice(2));
  const bin = process.env.DEALGATE_BIN;
  const transport = new StdioClientTransport({
    command: bin === undefined ? "dealgate" : process.execPath,
    args: bin === undefined ? ["mcp"] : [bin, "mcp"],
    env: Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)),
    stderr: "pipe",
  });
  // The server's status messages are noise here; keep them in case something goes wrong.
  let serverLog = "";
  transport.stderr?.on("data", (chunk) => {
    serverLog += chunk;
  });

  const client = new Client({ name: "demo-agent", version: "1.0.0" });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new Error(`Couldn't start dealgate's MCP server. ${serverLog || error.message}`.trim());
  }

  try {
    console.log("agent → propose_changes");
    for (const { object, recordId, fields } of changes) {
      const values = Object.entries(fields).map(([field, value]) => `${field} = ${value}`);
      console.log(`  ${object} ${recordId}: ${values.join(", ")}`);
    }

    const result = await client.callTool({ name: "propose_changes", arguments: { changes } });
    // The first text block is dealgate's plain-language summary; the second is JSON.
    const summary = result.content.find((block) => block.type === "text")?.text ?? "";
    console.log("dealgate →");
    for (const line of summary.split("\n")) console.log(`  ${line}`);
    if (result.isError) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
