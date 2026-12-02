import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Change } from "../change.js";
import { type Connector, CrmError } from "../crm/connector.js";
import type { FieldChange } from "../diff.js";
import { Gate, GateError } from "../gate/gate.js";
import type { Reason } from "../policy/evaluate.js";
import { hideFields, isHiddenField } from "../policy/hidden.js";
import { PolicyError } from "../policy/load.js";
import type { Policy } from "../policy/schema.js";
import { type Store, StoreError } from "../store/store.js";
import { describeProposal, describeRules, describeStatuses } from "./describe.js";

export interface McpServerOptions {
  /**
   * Reads the rules file. It's called on every tool call, so edits to the rules apply without
   * restarting the server, and a broken rules file stops writes instead of being ignored.
   */
  readPolicy: () => Promise<Policy>;
  store: Store;
  connector: Connector;
  /** The agent's name for the audit log. Defaults to the name the agent's app reports. */
  agent?: string;
  /** dealgate's version, reported to the agent's app. */
  version: string;
}

const instructions = `dealgate guards a CRM. Every change you make goes through rules a person set.
- Call get_rules first to see what you may read and change.
- Make every change with propose_changes. Each change is applied right away, held until a person approves it, or blocked, and the result says which and why.
- Use dryRun to preview, and requestId so a retried request isn't run twice.
- You can't approve, reject or undo changes; people do that. Check on held changes with get_change_status.`;

/** A tool call the server refuses, with a message for the agent. */
class ToolError extends Error {
  override readonly name = "ToolError";
}

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const fields = z
  .record(z.string(), fieldValue)
  .describe("Field values by the CRM's own field names, such as dealstage. null clears a field.");
const objectName = z
  .string()
  .min(1)
  .describe("The CRM object, such as contacts, companies or deals.");
const recordId = z.string().min(1).describe("The CRM's ID for the record.");

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), object: objectName, fields }),
  z.object({ action: z.literal("update"), object: objectName, recordId, fields }),
  z.object({ action: z.literal("delete"), object: objectName, recordId }),
]);

/**
 * The MCP server agents connect to. Reads go straight to the CRM (only for objects the rules
 * list); writes go through the gate, so they're checked, held or blocked, and logged. Fields
 * the rules hide are left out of everything the agent gets back, and requests that name one
 * are refused.
 */
export function createMcpServer(options: McpServerOptions): McpServer {
  const server = new McpServer({ name: "dealgate", version: options.version }, { instructions });
  const { store, connector } = options;

  const agentName = () => options.agent ?? server.server.getClientVersion()?.name ?? "agent";

  const policy = async (): Promise<Policy> => {
    const loaded = await options.readPolicy();
    if (loaded.crm !== connector.crm) {
      throw new ToolError(
        `The rules file now names a different CRM (${loaded.crm}) from the one this server was started with (${connector.crm}). Ask a person to restart the dealgate MCP server.`,
      );
    }
    return loaded;
  };

  /** The rules, after checking that the agent may read `object`. */
  const readable = async (object: string): Promise<Policy> => {
    const rules = await policy();
    if (!Object.hasOwn(rules.objects, object)) {
      throw new ToolError(
        `Reading ${object} isn't allowed: it isn't listed in the rules file. Call get_rules to see what you can read.`,
      );
    }
    return rules;
  };

  server.registerTool(
    "get_rules",
    {
      title: "Get the rules",
      description:
        "Shows what you may read and change in the CRM, and which changes need a person's approval. Call this before proposing changes.",
      annotations: { readOnlyHint: true },
    },
    () =>
      respond(async () => {
        const rules = await policy();
        return { summary: describeRules(rules), details: { ...rules } };
      }),
  );

  server.registerTool(
    "get_record",
    {
      title: "Get a record",
      description:
        "Reads one CRM record by ID. Pass fields to get only those; fields the record doesn't have come back as null.",
      inputSchema: {
        object: objectName,
        id: recordId,
        fields: z
          .array(z.string().min(1))
          .max(200)
          .optional()
          .describe("Only return these fields."),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      respond(async () => {
        const rules = await readable(args.object);
        const asked = (args.fields ?? []).map((f) => [args.object, f] as const);
        refuseHidden(rules, asked, "Reading", "Ask again without the hidden fields.");
        const record = await connector.get(args.object, args.id, args.fields);
        if (record === undefined) {
          throw new ToolError(`There is no ${args.object} record with ID ${args.id}.`);
        }
        return {
          summary: `Found ${args.object} ${args.id}.`,
          details: { record: hideFields(rules, record) },
        };
      }),
  );

  server.registerTool(
    "search_records",
    {
      title: "Search records",
      description:
        "Finds CRM records whose fields have exactly the given values, such as { dealstage: 'contractsent' }. Without where, lists records in ID order.",
      inputSchema: {
        object: objectName,
        where: fields.optional().describe("Exact field values to match."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("At most this many (default 100)."),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      respond(async () => {
        const rules = await readable(args.object);
        // A search by a hidden field would tell the agent its value, by what matches.
        const where = Object.keys(args.where ?? {}).map((f) => [args.object, f] as const);
        refuseHidden(rules, where, "Searching by", "Search by other fields.");
        const found = await connector.search(args.object, {
          ...(args.where === undefined ? {} : { where: args.where }),
          limit: args.limit ?? 100,
        });
        const records = found.map((record) => hideFields(rules, record));
        const noun = records.length === 1 ? "record" : "records";
        return { summary: `Found ${records.length} ${args.object} ${noun}.`, details: { records } };
      }),
  );

  server.registerTool(
    "propose_changes",
    {
      title: "Propose changes",
      description:
        "Creates, updates or deletes CRM records, checked against the rules. Each change is applied right away, held for a person's approval, or blocked; the result says which and why. If any change is blocked, nothing in the request runs.",
      inputSchema: {
        changes: z.array(change).min(1).max(100).describe("The changes, applied in this order."),
        requestId: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe(
            "Your own ID for this request. Sending it again returns the first result instead of running the changes twice.",
          ),
        dryRun: z
          .boolean()
          .optional()
          .describe("Show what would happen without saving or writing anything."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    (args) =>
      respond(async () => {
        const rules = await policy();
        // The gate reads each record before checking the rules, and the result shows its
        // current values. So an object the agent can't read can't be proposed either.
        const unlisted = [...new Set(args.changes.map((c) => c.object))].filter(
          (object) => !Object.hasOwn(rules.objects, object),
        );
        if (unlisted.length > 0) {
          throw new ToolError(
            `Changing ${unlisted.join(", ")} isn't allowed: ${unlisted.length === 1 ? "it isn't" : "they aren't"} listed in the rules file. Nothing was run. Call get_rules to see what you can change.`,
          );
        }
        // For the same reason, and because an agent can't change what it can't see, changes
        // that set a hidden field are refused before anything is read too.
        refuseHidden(
          rules,
          args.changes.flatMap((c) =>
            c.action === "delete" ? [] : Object.keys(c.fields).map((f) => [c.object, f] as const),
          ),
          "Changing",
          "Nothing was run. Call get_rules to see what you can change.",
        );

        const gate = new Gate({ policy: rules, connector, store });
        const result = await gate.propose({
          agent: agentName(),
          changes: args.changes,
          ...(args.requestId === undefined ? {} : { requestId: args.requestId }),
          ...(args.dryRun === undefined ? {} : { dryRun: args.dryRun }),
        });
        const shown = { ...result, changes: result.changes.map((c) => withoutHidden(rules, c)) };
        return { summary: describeProposal(shown), details: { ...shown } };
      }),
  );

  server.registerTool(
    "get_change_status",
    {
      title: "Get change status",
      description:
        "Checks on changes by their IDs: whether they're still waiting, were approved and applied, rejected, failed or undone.",
      inputSchema: {
        ids: z
          .array(z.number().int().positive())
          .min(1)
          .max(100)
          .describe("Change IDs from propose_changes."),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      respond(async () => {
        const rules = await policy();
        const found = args.ids
          .flatMap((id) => store.getChange(id) ?? [])
          .map((change) => withoutHidden(rules, change));
        const missing = args.ids.filter((id) => !found.some((change) => change.id === id));
        return { summary: describeStatuses(found, missing), details: { changes: found, missing } };
      }),
  );

  return server;
}

/**
 * Refuses a request that names hidden fields, such as asking to read them. `fields` are
 * `[object, field]` pairs. The message says which fields, then `next`: what the agent can do
 * instead.
 */
function refuseHidden(
  rules: Policy,
  fields: readonly (readonly [object: string, field: string])[],
  action: string,
  next: string,
): void {
  const hidden = fields.filter(([object, field]) => isHiddenField(rules, object, field));
  if (hidden.length === 0) return;
  const names = [...new Set(hidden.map(([object, field]) => `${object}.${field}`))];
  const they = names.length === 1 ? "it's" : "they're";
  throw new ToolError(
    `${action} ${names.join(", ")} isn't allowed: ${they} hidden from agents by the rules file. ${next}`,
  );
}

/**
 * A change without hidden fields: in its values, its before/after and its reasons (a rule's
 * reason can quote a value). Agents can't set hidden fields, but a delete's before/after
 * lists every field, and a stored change may be from before a field was hidden.
 */
function withoutHidden<T extends { change: Change; diff: FieldChange[]; reasons: Reason[] }>(
  rules: Policy,
  item: T,
): T {
  const { change } = item;
  const shown = (field: string) => !isHiddenField(rules, change.object, field);
  return {
    ...item,
    change:
      change.action === "delete"
        ? change
        : {
            ...change,
            fields: Object.fromEntries(Object.entries(change.fields).filter(([f]) => shown(f))),
          },
    diff: item.diff.filter((f) => shown(f.field)),
    reasons: item.reasons.filter((r) => r.field === undefined || shown(r.field)),
  };
}

interface ToolOutput {
  summary: string;
  details: Record<string, unknown>;
}

/**
 * Runs a tool and shapes its result: the plain summary first, then the details as JSON text
 * (for apps that only show text) and as structured content. Errors become tool errors the
 * agent can read, never crashes.
 */
async function respond(run: () => Promise<ToolOutput>): Promise<CallToolResult> {
  try {
    const { summary, details } = await run();
    return {
      content: [
        { type: "text", text: summary },
        { type: "text", text: JSON.stringify(details, null, 2) },
      ],
      structuredContent: details,
    };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: messageFor(error) }] };
  }
}

function messageFor(error: unknown): string {
  if (
    error instanceof ToolError ||
    error instanceof GateError ||
    error instanceof CrmError ||
    error instanceof StoreError ||
    error instanceof PolicyError
  ) {
    return error.message;
  }
  return `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
}
