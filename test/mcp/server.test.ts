import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { rulesTemplate } from "../../src/cli/templates.js";
import { DemoConnector } from "../../src/crm/index.js";
import { Gate } from "../../src/gate/index.js";
import { createMcpServer } from "../../src/mcp/index.js";
import { parsePolicy } from "../../src/policy/index.js";
import { Store } from "../../src/store/index.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** Starts a server on the demo CRM and connects a client to it, like an agent's app would. */
async function connect(options: { agent?: string; rules?: string } = {}) {
  const store = Store.inMemory();
  const crm = DemoConnector.inMemory();
  let rules = options.rules ?? rulesTemplate("demo");

  const server = createMcpServer({
    readPolicy: async () => parsePolicy(rules),
    store,
    connector: crm,
    version: "test",
    ...(options.agent === undefined ? {} : { agent: options.agent }),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test-agent-app", version: "1.0.0" });
  await client.connect(clientSide);

  cleanups.push(async () => {
    await client.close();
    store.close();
    crm.close();
  });

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return {
      isError: result.isError === true,
      text: content[0]?.text ?? "",
      data: result.structuredContent as Record<string, unknown> | undefined,
    };
  };
  const setRules = (text: string) => {
    rules = text;
  };
  return { client, store, crm, call, setRules };
}

const moveStage = {
  action: "update",
  object: "deals",
  recordId: "301",
  fields: { dealstage: "decisionmakerboughtin" },
};

describe("the server", () => {
  it("offers five tools, marking the read-only ones", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual([
      "get_rules",
      "get_record",
      "search_records",
      "propose_changes",
      "get_change_status",
    ]);
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint).map((t) => t.name);
    expect(readOnly).toEqual(["get_rules", "get_record", "search_records", "get_change_status"]);
  });

  it("tells the agent how to work with it", async () => {
    const { client } = await connect();
    expect(client.getInstructions()).toMatch(/Call get_rules first/);
    expect(client.getInstructions()).toMatch(/can't approve, reject or undo/);
  });
});

describe("get_rules", () => {
  it("describes what the agent may read and change", async () => {
    const { call } = await connect();
    const { text, data } = await call("get_rules");

    expect(text.split("\n")).toEqual([
      "CRM: demo. Anything not listed here is blocked.",
      "- contacts: create allowed; update allowed for firstname, lastname, phone, jobtitle; update needs approval for email, lifecyclestage; other fields blocked; delete blocked.",
      "- companies: create needs approval; update allowed for phone, city; update needs approval for name, domain, industry; other fields blocked; delete blocked.",
      "- deals: create needs approval; update allowed for description, closedate, amount; update needs approval for dealname, dealstage; other fields blocked; delete blocked.",
      "Value rules, which apply when creating or updating and can only make a decision stricter:",
      '- Rule "big-deal": if deals.amount is more than 10000, the change needs approval.',
      '- Rule "people-close-deals": if deals.dealstage equals "closedwon", the change is blocked.',
      "A request with more than 10 changes needs approval as a whole.",
      "You can read: contacts, companies, deals.",
    ]);
    expect(data).toMatchObject({ crm: "demo", default: "deny" });
  });
});

describe("reading", () => {
  it("gets a record, or only some of its fields", async () => {
    const { call } = await connect();

    const full = await call("get_record", { object: "deals", id: "301" });
    expect(full.text).toBe("Found deals 301.");
    expect(full.data).toMatchObject({ record: { fields: { dealname: "Acme Corp — renewal" } } });

    const some = await call("get_record", { object: "deals", id: "301", fields: ["amount", "x"] });
    expect(some.data).toEqual({
      record: { object: "deals", id: "301", fields: { amount: "20000", x: null } },
    });
  });

  it("searches by exact values", async () => {
    const { call } = await connect();
    const result = await call("search_records", {
      object: "contacts",
      where: { lifecyclestage: "customer" },
    });

    expect(result.text).toBe("Found 2 contacts records.");
    const records = (result.data?.records ?? []) as { id: string }[];
    expect(records.map((record) => record.id)).toEqual(["101", "104"]);
    expect((await call("search_records", { object: "deals", limit: 1 })).text).toBe(
      "Found 1 deals record.",
    );
  });

  it("only reads objects the rules file lists", async () => {
    const { call } = await connect({
      rules: "version: 1\ncrm: demo\nobjects:\n  contacts:\n    update: allow\n",
    });

    expect(await call("get_record", { object: "deals", id: "301" })).toMatchObject({
      isError: true,
      text: "Reading deals isn't allowed: it isn't listed in the rules file. Call get_rules to see what you can read.",
    });
    expect((await call("search_records", { object: "constructor" })).isError).toBe(true);
    expect((await call("get_record", { object: "contacts", id: "101" })).isError).toBe(false);
  });

  it("can't be worked around by proposing a change to an unlisted object", async () => {
    // A proposal's result shows the record's current values, so it would leak what get_record
    // refuses to show. Proposals for unlisted objects are refused before anything is read.
    const { call, store } = await connect({
      rules: "version: 1\ncrm: demo\ndefault: approve\nobjects:\n  contacts:\n    update: allow\n",
    });
    const result = await call("propose_changes", {
      dryRun: true,
      changes: [
        { action: "update", object: "deals", recordId: "301", fields: { amount: 1 } },
        { action: "update", object: "contacts", recordId: "101", fields: { jobtitle: "COO" } },
      ],
    });

    expect(result).toMatchObject({
      isError: true,
      text: "Changing deals isn't allowed: it isn't listed in the rules file. Nothing was run. Call get_rules to see what you can change.",
    });
    expect(result.text).not.toContain("20000");
    expect(store.listChanges()).toEqual([]);
  });

  it("says when a record doesn't exist", async () => {
    const { call } = await connect();
    expect(await call("get_record", { object: "deals", id: "999" })).toMatchObject({
      isError: true,
      text: "There is no deals record with ID 999.",
    });
  });
});

describe("propose_changes", () => {
  it("applies allowed changes and holds the rest, explaining each", async () => {
    const { call, crm } = await connect();
    const result = await call("propose_changes", {
      changes: [
        moveStage,
        { action: "update", object: "contacts", recordId: "101", fields: { jobtitle: "COO" } },
      ],
    });

    expect(result.isError).toBe(false);
    expect(result.text.split("\n")).toEqual([
      "- Change 1 (update deals 301): waiting for a person to approve it.",
      "  Why: Changing deals.dealstage needs approval.",
      "- Change 2 (update contacts 101): applied.",
      "A person has to approve the held changes; you can't approve them yourself. Check on them later with get_change_status.",
    ]);
    expect((await crm.get("contacts", "101"))?.fields.jobtitle).toBe("COO");
    expect((await crm.get("deals", "301"))?.fields.dealstage).toBe("contractsent");
  });

  it("runs nothing when a change is blocked, and says why", async () => {
    const { call, crm } = await connect();
    const result = await call("propose_changes", {
      changes: [
        { action: "update", object: "contacts", recordId: "101", fields: { jobtitle: "COO" } },
        { ...moveStage, fields: { dealstage: "closedwon" } },
      ],
    });

    expect(result.text).toContain(
      "- Change 1 (update contacts 101): not run, because another change in this request is blocked.",
    );
    expect(result.text).toContain("- Change 2 (update deals 301): blocked by the rules.");
    expect(result.text).toContain('Why: Rule "people-close-deals"');
    expect(result.text).toContain("Nothing in this request was run");
    expect((await crm.get("contacts", "101"))?.fields.jobtitle).toBe("VP Operations");
  });

  it("previews with dryRun, saving nothing", async () => {
    const { call, store } = await connect();
    const result = await call("propose_changes", {
      dryRun: true,
      changes: [{ ...moveStage, fields: { amount: 50000 } }],
    });

    expect(result.text.split("\n")).toEqual([
      "Dry run: nothing was saved or written. This is what would happen:",
      "- update deals 301: would wait for a person to approve it.",
      '  Why: Rule "big-deal": deals.amount is 50000, more than 10000, so this needs approval.',
    ]);
    expect(store.listChanges()).toEqual([]);
  });

  it("reports a new record's ID", async () => {
    const { call } = await connect();
    const result = await call("propose_changes", {
      changes: [{ action: "create", object: "contacts", fields: { firstname: "Ada" } }],
    });
    expect(result.text).toBe(
      "- Change 1 (create contacts 1000): applied. The new record's ID is 1000.",
    );
  });

  it("returns the first result when a request ID is sent again", async () => {
    const { call, store } = await connect();
    const args = { requestId: "agent-req-1", changes: [moveStage] };
    await call("propose_changes", args);
    const again = await call("propose_changes", args);

    expect(again.text).toMatch(/^You sent this request ID before\./);
    expect(store.listChanges()).toHaveLength(1);
  });

  it("records the name the agent's app reports, or the one the server was given", async () => {
    const reported = await connect();
    await reported.call("propose_changes", { changes: [moveStage] });
    expect(reported.store.getRequest(reported.store.listChanges()[0]?.requestId ?? "")?.agent).toBe(
      "test-agent-app",
    );

    const named = await connect({ agent: "pipeline-bot" });
    await named.call("propose_changes", { changes: [moveStage] });
    expect(named.store.listAudit()[0]?.actor).toBe("pipeline-bot");
  });

  it("reports problems as tool errors", async () => {
    const { call } = await connect();

    expect(
      await call("propose_changes", { changes: [{ ...moveStage, recordId: "999" }] }),
    ).toMatchObject({ isError: true, text: "There is no deals record with ID 999." });

    // An update without a record ID fails the tool's own input check.
    const invalid = await call("propose_changes", {
      changes: [{ action: "update", object: "deals", fields: {} }],
    });
    expect(invalid.isError).toBe(true);
  });
});

describe("get_change_status", () => {
  it("reports where each change is, including approvals made by people", async () => {
    const { call, store, crm } = await connect();
    await call("propose_changes", { changes: [moveStage] });
    await call("propose_changes", { changes: [{ ...moveStage, fields: { amount: 12000 } }] });

    // A person approves change 1 through the gate, as the CLI does.
    const policy = parsePolicy(rulesTemplate("demo"));
    await new Gate({ policy, store, connector: crm }).approve(1, "maya");

    const result = await call("get_change_status", { ids: [1, 2, 99] });
    expect(result.text.split("\n")).toEqual([
      "- Change 1 (update deals 301): applied, approved by maya.",
      "- Change 2 (update deals 301): still waiting for a person to approve it.",
      "- There is no change 99.",
    ]);
    expect(result.data?.missing).toEqual([99]);
  });
});

describe("rule changes", () => {
  it("apply on the next call, without a restart", async () => {
    const { call, setRules } = await connect();
    const contactUpdate = {
      changes: [
        { action: "update", object: "contacts", recordId: "101", fields: { jobtitle: "COO" } },
      ],
      dryRun: true,
    };
    expect((await call("propose_changes", contactUpdate)).text).toContain("would be applied");

    setRules(
      rulesTemplate("demo").replace("allow: [firstname, lastname, phone, jobtitle]", "allow: []"),
    );
    expect((await call("propose_changes", contactUpdate)).text).toContain("would be blocked");
  });

  it("stop writes when the rules file breaks, or names another CRM", async () => {
    const { call, setRules } = await connect();

    setRules("version: 1\ncrm: demo\nobjects:\n  deals:\n    updte: allow\n");
    expect(await call("propose_changes", { changes: [moveStage] })).toMatchObject({
      isError: true,
      text: expect.stringContaining('objects.deals: unknown key "updte"'),
    });

    setRules("version: 1\ncrm: hubspot\n");
    expect((await call("get_rules")).text).toMatch(
      /Ask a person to restart the dealgate MCP server/,
    );
  });
});
