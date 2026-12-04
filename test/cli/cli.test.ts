import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Change } from "../../src/change.js";
import { describeStuck } from "../../src/cli/format.js";
import { type CliIo, runCli } from "../../src/cli/run.js";
import { rulesTemplate } from "../../src/cli/templates.js";
import {
  type Connector,
  DemoConnector,
  demoCrmPathFor,
  demoRecords,
  HubSpotConnector,
  MemoryConnector,
} from "../../src/crm/index.js";
import { Gate, type StuckCheck } from "../../src/gate/index.js";
import { loadPolicy } from "../../src/policy/index.js";
import { Store } from "../../src/store/index.js";
import { fakeHubSpot, fakeToken } from "../crm/fake-hubspot.js";

// These tests write many small database files, which can take seconds on a busy disk.
vi.setConfig({ testTimeout: 20_000 });

let dir: string;
let time: number;

// Creating a project's databases is the slow part on Windows (each write waits for the disk),
// so each kind of project is created once and copied into every test that needs one. The
// tests for "init" itself still run it.
let templates: string;

beforeAll(async () => {
  templates = mkdtempSync(join(tmpdir(), "dealgate-cli-templates-"));
  for (const kind of ["demo", "hubspot"] as const) {
    const args = ["init", "--dir", join(templates, kind), ...(kind === "demo" ? ["--demo"] : [])];
    const code = await runCli(args, {
      stdout: () => {},
      stderr: () => {},
      cwd: templates,
      username: "maya",
    });
    if (code !== 0) throw new Error(`Couldn't create the ${kind} template project.`);
  }
}, 30_000);

afterAll(() => {
  rmSync(templates, { recursive: true, force: true });
});

/** Fills the test's folder with a freshly initialized project. */
function useProject(kind: "demo" | "hubspot"): void {
  cpSync(join(templates, kind), dir, { recursive: true });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dealgate-cli-"));
  time = Date.parse("2026-12-01T09:00:00.000Z");
  extraIo = {};
});

/** Extra settings for the next `dealgate` runs in a test, such as a HubSpot token. */
let extraIo: Partial<CliIo> = {};

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A clock that moves forward one minute on every reading. */
const now = () => {
  time += 60_000;
  return new Date(time);
};

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

async function dealgate(...args: string[]): Promise<Run> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(args, {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    cwd: dir,
    username: "maya",
    now,
    ...extraIo,
  });
  return { code, stdout, stderr };
}

/** Proposes changes the way the MCP server will, using the library directly. */
async function propose(changes: Change[], connector?: Connector) {
  const policy = await loadPolicy(join(dir, "dealgate.yaml"));
  const store = Store.openInProject(dir, { now });
  const demo = connector === undefined ? DemoConnector.open(demoCrmPathFor(dir)) : undefined;
  try {
    const gate = new Gate({ policy, store, connector: connector ?? (demo as DemoConnector) });
    return await gate.propose({ agent: "sales-assistant", changes });
  } finally {
    demo?.close();
    store.close();
  }
}

async function readDemo(object: string, id: string) {
  const crm = DemoConnector.open(demoCrmPathFor(dir));
  try {
    return await crm.get(object, id);
  } finally {
    crm.close();
  }
}

const moveStage: Change = {
  action: "update",
  object: "deals",
  recordId: "301",
  fields: { dealstage: "decisionmakerboughtin" },
};
const moveCloseDate: Change = {
  action: "update",
  object: "deals",
  recordId: "301",
  fields: { closedate: "2027-01-15" },
};

describe("init", () => {
  it("creates the rules file, the database and the demo CRM", async () => {
    const result = await dealgate("init", "--demo");

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("Created dealgate.yaml (CRM: demo).");
    expect(readFileSync(join(dir, "dealgate.yaml"), "utf8")).toBe(rulesTemplate("demo"));
    expect(existsSync(join(dir, ".dealgate", "dealgate.db"))).toBe(true);
    expect(existsSync(join(dir, ".dealgate", ".gitignore"))).toBe(true);
    expect((await readDemo("deals", "301"))?.fields.dealname).toBe("Acme Corp — renewal");
  });

  it("uses HubSpot unless --demo is given", async () => {
    expect((await dealgate("init")).code).toBe(0);
    expect(readFileSync(join(dir, "dealgate.yaml"), "utf8")).toContain("\ncrm: hubspot\n");
    expect(existsSync(demoCrmPathFor(dir))).toBe(false);
  });

  it("won't replace an existing rules file without --force", async () => {
    await dealgate("init");
    const again = await dealgate("init", "--demo");
    expect(again).toMatchObject({
      code: 1,
      stderr: "dealgate.yaml already exists. Use --force to replace it.\n",
    });
    expect((await dealgate("init", "--demo", "--force")).code).toBe(0);
    expect(readFileSync(join(dir, "dealgate.yaml"), "utf8")).toContain("\ncrm: demo\n");
  });

  it("writes the same file as examples/dealgate.yaml", () => {
    const example = new URL("../../examples/dealgate.yaml", import.meta.url);
    expect(rulesTemplate("hubspot")).toBe(readFileSync(example, "utf8").replaceAll("\r\n", "\n"));
  });
});

describe("check", () => {
  it("summarizes a valid rules file", async () => {
    useProject("demo");
    const result = await dealgate("check");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "dealgate.yaml is valid.",
        "  CRM           demo",
        "  Default       deny",
        "  Objects       contacts, companies, deals",
        "  Hidden        (none)",
        "  Rules         2",
        "  Change limit  10 per request",
        "",
      ].join("\n"),
    );
  });

  it("lists the fields hidden from agents", async () => {
    useProject("demo");
    writeFileSync(
      join(dir, "dealgate.yaml"),
      "version: 1\ncrm: demo\nobjects:\n  contacts:\n    hidden: [email, phone]\n  deals:\n    hidden: [amount]\n",
    );

    expect((await dealgate("check")).stdout).toContain(
      "\n  Hidden        contacts.email, contacts.phone, deals.amount\n",
    );
    expect(JSON.parse((await dealgate("check", "--json")).stdout)).toMatchObject({
      hidden: ["contacts.email", "contacts.phone", "deals.amount"],
    });
  });

  it("notes when the HubSpot token is missing", async () => {
    useProject("hubspot");
    expect((await dealgate("check")).stdout).toContain("dealgate needs a HubSpot access token");

    extraIo = { env: { HUBSPOT_TOKEN: fakeToken } };
    expect((await dealgate("check")).stdout).not.toContain("Note:");
  });

  it("lists every problem in an invalid file", async () => {
    writeFileSync(
      join(dir, "dealgate.yaml"),
      "version: 2\ncrm: hubspot\nobjects:\n  deals:\n    updte: allow\n",
    );
    const result = await dealgate("check");

    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      'Invalid rules file dealgate.yaml:\n  - version: must be 1\n  - objects.deals: unknown key "updte"\n',
    );
  });

  it("says how to create a missing rules file", async () => {
    expect(await dealgate("check")).toMatchObject({
      code: 1,
      stderr: `There's no rules file at dealgate.yaml. Run "dealgate init" to create one.\n`,
    });
  });

  it("prints JSON with --json", async () => {
    useProject("demo");
    expect(JSON.parse((await dealgate("check", "--json")).stdout)).toMatchObject({
      valid: true,
      crm: "demo",
      rules: 2,
    });

    writeFileSync(join(dir, "dealgate.yaml"), "version: 1\n");
    const invalid = await dealgate("check", "--json");
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.stdout)).toEqual({ valid: false, problems: ["crm: is required"] });
  });
});

describe("pending and show", () => {
  it("say what to do when there's no dealgate data yet", async () => {
    const result = await dealgate("pending");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `There's no dealgate data at ${join(".dealgate", "dealgate.db")}.`,
    );
    expect(existsSync(join(dir, ".dealgate"))).toBe(false);
  });

  it("list waiting changes", async () => {
    useProject("demo");
    expect((await dealgate("pending")).stdout).toBe("Nothing is waiting for approval.\n");

    await propose([moveStage]);
    const result = await dealgate("pending");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      "ID  Agent            Change            Fields     Waiting since",
    );
    expect(result.stdout).toContain(
      "1   sales-assistant  update deals 301  dealstage  2026-12-01 09:01 UTC",
    );

    const json = JSON.parse((await dealgate("pending", "--json")).stdout);
    expect(json).toHaveLength(1);
    expect(json[0]).toMatchObject({ id: 1, agent: "sales-assistant", status: "pending" });
  });

  it("show before and after, the reasons and the history", async () => {
    useProject("demo");
    await propose([moveStage]);
    const result = await dealgate("show", "1");

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      [
        "Change 1: waiting for approval",
        "  Agent     sales-assistant",
        "  Change    update deals 301",
        "  Proposed  2026-12-01 09:01 UTC",
        "",
        "  Field      Before        After",
        "  dealstage  contractsent  decisionmakerboughtin",
        "",
        "Why:",
        "  - Changing deals.dealstage needs approval.",
        "",
        "History:",
        "  When                  Event     By",
        "  2026-12-01 09:02 UTC  proposed  sales-assistant",
        "",
      ].join("\n"),
    );
  });

  it("explain bad or unknown change IDs", async () => {
    useProject("demo");
    expect((await dealgate("show", "99")).stderr).toBe("There is no change 99.\n");
    expect((await dealgate("show", "abc")).stderr).toBe(
      '"abc" isn\'t a change ID. Change IDs are numbers, like 42.\n',
    );
  });
});

describe("approve and reject", () => {
  it("approve writes the change to the demo CRM", async () => {
    useProject("demo");
    await propose([moveStage]);

    const result = await dealgate("approve", "1");

    expect(result).toMatchObject({
      code: 0,
      stdout: "Change 1 approved by maya and applied: update deals 301.\n",
    });
    expect((await readDemo("deals", "301"))?.fields.dealstage).toBe("decisionmakerboughtin");
  });

  it("approve records the name given with --as", async () => {
    useProject("demo");
    await propose([moveStage]);
    await dealgate("approve", "1", "--as", "liam");

    expect(JSON.parse((await dealgate("show", "1", "--json")).stdout).decidedBy).toBe("liam");
  });

  it("approve handles several IDs and reports each problem", async () => {
    useProject("demo");
    await propose([moveStage]);

    const result = await dealgate("approve", "1", "7");
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("Change 1 approved by maya and applied: update deals 301.\n");
    expect(result.stderr).toBe("There is no change 7.\n");
  });

  it("approve writes nothing when the record changed since the agent asked", async () => {
    useProject("demo");
    await propose([moveStage]);
    const crm = DemoConnector.open(demoCrmPathFor(dir));
    await crm.update("deals", "301", { dealstage: "closedlost" });
    crm.close();

    const result = await dealgate("approve", "1");
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(
      /^Change 1 was approved by maya, but not applied: The record changed after this change was proposed/,
    );
  });

  it("approve refuses, and leaves the change waiting, without a HubSpot token", async () => {
    useProject("hubspot");
    await propose([moveStage], new MemoryConnector({ records: demoRecords() }));

    const result = await dealgate("approve", "1");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Set the HUBSPOT_TOKEN environment variable");
    expect(JSON.parse((await dealgate("show", "1", "--json")).stdout).status).toBe("pending");
  });

  it("approve writes to HubSpot when HUBSPOT_TOKEN is set", async () => {
    useProject("hubspot");
    const hubspot = fakeHubSpot();
    await propose([moveStage], new HubSpotConnector({ token: fakeToken, fetch: hubspot.fetch }));

    extraIo = { env: { HUBSPOT_TOKEN: fakeToken }, fetch: hubspot.fetch };
    expect(await dealgate("approve", "1")).toMatchObject({
      code: 0,
      stdout: "Change 1 approved by maya and applied: update deals 301.\n",
    });
    expect(hubspot.records.get("deals")?.get("301")?.dealstage).toBe("decisionmakerboughtin");
  });

  it("reject needs no CRM and records the note", async () => {
    useProject("hubspot");
    await propose([moveStage], new MemoryConnector({ records: demoRecords() }));

    expect(await dealgate("reject", "1", "--note", "Wait for the contract")).toMatchObject({
      code: 0,
      stdout: "Change 1 rejected by maya. Nothing was written.\n",
    });
    expect((await dealgate("log")).stdout).toContain("note: Wait for the contract");
    expect((await dealgate("reject", "1")).stderr).toBe(
      "Change 1 is rejected, so it can't be rejected.\n",
    );
  });

  it("print JSON with --json", async () => {
    useProject("demo");
    await propose([moveStage]);
    const result = JSON.parse((await dealgate("approve", "1", "2", "--json")).stdout);

    expect(result).toEqual([
      { id: 1, ok: true, result: expect.objectContaining({ status: "applied" }) },
      { id: 2, ok: false, error: "There is no change 2." },
    ]);
  });
});

describe("undo", () => {
  it("puts an applied update back in the demo CRM", async () => {
    useProject("demo");
    await propose([moveCloseDate]);

    const result = await dealgate("undo", "1");

    expect(result).toMatchObject({
      code: 0,
      stdout: "Change 1 undone by maya.\n  deals.closedate: 2027-01-15 -> 2026-12-15\n",
    });
    expect((await readDemo("deals", "301"))?.fields.closedate).toBe("2026-12-15");
  });

  it("reports fields someone changed since, and leaves them alone", async () => {
    useProject("demo");
    await propose([
      {
        action: "update",
        object: "contacts",
        recordId: "101",
        fields: { jobtitle: "COO", lastname: "Chen-Li" },
      },
    ]);
    const crm = DemoConnector.open(demoCrmPathFor(dir));
    await crm.update("contacts", "101", { jobtitle: "CEO" });
    crm.close();

    expect((await dealgate("undo", "1")).stdout).toBe(
      [
        "Change 1 undone by maya.",
        "  contacts.lastname: Chen-Li -> Chen",
        "  Left alone contacts.jobtitle: it's now CEO, not COO, so someone changed it after dealgate did.",
        "",
      ].join("\n"),
    );
  });

  it("deletes a record dealgate created", async () => {
    useProject("demo");
    await propose([{ action: "create", object: "contacts", fields: { firstname: "Ada" } }]);

    expect((await dealgate("undo", "1")).stdout).toContain(
      "Deleted contacts 1000, which dealgate had created.",
    );
    expect(await readDemo("contacts", "1000")).toBeUndefined();
  });

  it("refuses changes that aren't applied", async () => {
    useProject("demo");
    await propose([moveStage]);
    expect(await dealgate("undo", "1")).toMatchObject({
      code: 1,
      stderr: "Change 1 is waiting for approval, so it can't be undone.\n",
    });
  });
});

describe("resolve", () => {
  /** Leaves change 1 stuck, as if dealgate stopped while writing it. */
  async function getStuck({ written }: { written: boolean }, change: Change = moveStage) {
    await propose([change]);
    const store = Store.openInProject(dir, { now });
    const crm = DemoConnector.open(demoCrmPathFor(dir));
    try {
      store.setStatus(1, { from: ["pending", "applied"], to: "applying" });
      if (change.action === "update") {
        const record = await crm.get(change.object, change.recordId, Object.keys(change.fields));
        if (record !== undefined) store.saveSnapshot(1, record);
        if (written) await crm.update(change.object, change.recordId, change.fields);
      }
    } finally {
      crm.close();
      store.close();
    }
    time += 10 * 60_000;
  }

  it("pending warns about stuck changes, and keeps its JSON a list of waiting ones", async () => {
    useProject("demo");
    await getStuck({ written: true });
    const result = await dealgate("pending");

    expect(result).toMatchObject({ code: 0, stdout: "Nothing is waiting for approval.\n" });
    expect(result.stderr).toContain("dealgate doesn't know whether these changes reached the CRM:");
    expect(result.stderr).toMatch(
      /1 +sales-assistant +update deals 301 .*dealgate stopped partway/,
    );
    expect(result.stderr).toContain('Run "dealgate resolve <id>"');
    expect(JSON.parse((await dealgate("pending", "--json")).stdout)).toEqual([]);
  });

  it("shows what the CRM has, then marks the change applied", async () => {
    useProject("demo");
    await getStuck({ written: true });

    const check = await dealgate("resolve", "1");
    expect(check).toMatchObject({ code: 0, stderr: "" });
    expect(check.stdout).toBe(
      [
        "dealgate doesn't know whether change 1 reached the CRM: update deals 301.",
        "",
        "  Field      Before        Asked for              Now",
        "  dealstage  contractsent  decisionmakerboughtin  decisionmakerboughtin",
        "",
        "The CRM has the new values, so the change looks applied.",
        "",
        "If the CRM has the change:  dealgate resolve 1 --applied",
        "If it doesn't:              dealgate resolve 1 --failed",
        "",
      ].join("\n"),
    );
    expect(JSON.parse((await dealgate("resolve", "1", "--json")).stdout)).toMatchObject({
      changeId: 1,
      looksApplied: "yes",
    });

    const result = await dealgate("resolve", "1", "--applied");
    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(result.stdout).toContain("Change 1 marked applied by maya: update deals 301.\n");
    expect((await dealgate("pending")).stderr).toBe("");
    expect((await dealgate("log")).stdout).toMatch(/applied +maya +1 +resolved by hand/);

    expect((await dealgate("undo", "1")).code).toBe(0);
    expect((await readDemo("deals", "301"))?.fields.dealstage).toBe("contractsent");
  });

  it("marks a change failed under the name given with --as, without a HubSpot token", async () => {
    useProject("hubspot");
    await propose([moveStage], new MemoryConnector({ records: demoRecords() }));
    const store = Store.openInProject(dir, { now });
    store.setStatus(1, { from: "pending", to: "applying" });
    store.close();
    time += 10 * 60_000;

    expect((await dealgate("resolve", "1")).stderr).toContain("needs a HubSpot access token");
    const result = await dealgate("resolve", "1", "--failed", "--as", "liam", "--json");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ id: 1, status: "failed" });
    expect((await dealgate("log")).stdout).toMatch(/failed +liam +1 +resolved by hand/);
  });

  it("settles an approved change when HubSpot's answer was lost", async () => {
    useProject("hubspot");
    const hubspot = fakeHubSpot();
    await propose([moveStage], new HubSpotConnector({ token: fakeToken, fetch: hubspot.fetch }));
    const losesAnswers: typeof fetch = async (url, init) => {
      const response = await hubspot.fetch(url, init);
      if (init?.method === "PATCH") throw new TypeError("fetch failed");
      return response;
    };

    extraIo = { env: { HUBSPOT_TOKEN: fakeToken }, fetch: losesAnswers };
    const approved = await dealgate("approve", "1");
    expect(approved.code).toBe(1);
    expect(approved.stderr).toContain(
      "Change 1 was approved by maya, but may not have been applied",
    );
    expect(approved.stderr).toContain('Run "dealgate resolve 1" to check the CRM and settle it.');
    expect((await dealgate("pending")).stderr).toContain("no clear answer from the CRM");

    expect((await dealgate("resolve", "1")).stdout).toContain("so the change looks applied");
    expect((await dealgate("resolve", "1", "--applied")).code).toBe(0);
    expect((await dealgate("pending")).stderr).toBe("");
    expect((await dealgate("show", "1")).stdout).not.toContain("Error");
  });

  it("explains a change that isn't stuck, and flags that don't fit together", async () => {
    useProject("demo");
    await propose([moveStage]);
    expect(await dealgate("resolve", "1")).toMatchObject({
      code: 1,
      stderr: "Change 1 is waiting for approval, so it can't be resolved.\n",
    });
    expect((await dealgate("resolve", "1", "--applied", "--failed")).stderr).toBe(
      "Use --applied or --failed, not both.\n",
    );
    expect((await dealgate("resolve", "1", "--failed", "--record", "5")).stderr).toBe(
      "--record only goes with --applied.\n",
    );
  });
});

describe("describeStuck", () => {
  const check: StuckCheck = {
    changeId: 7,
    change: { action: "create", object: "contacts", fields: { firstname: "Ada" } },
    started: true,
    looksApplied: "unclear",
    fields: [],
    similarRecordIds: [],
    matchedOn: ["firstname"],
  };
  const update: StuckCheck = { ...check, change: moveStage, matchedOn: [] };
  const remove: StuckCheck = {
    ...check,
    change: { action: "delete", object: "contacts", recordId: "104" },
    matchedOn: [],
  };
  const now = { field: "dealstage", before: "a", after: "b", current: "c" };

  it.each<[string, StuckCheck, string]>([
    ["a create with matches", { ...check, similarRecordIds: ["5", "6"] }, "same firstname: 5, 6."],
    ["a create without matches", check, "found no contacts record with the same firstname"],
    ["a create it can't search for", { ...check, matchedOn: [] }, "Look in the CRM for the new"],
    ["a create's command", check, "dealgate resolve 7 --applied --record <record ID>"],
    ["an update that didn't happen", { ...update, looksApplied: "no" }, "still has the old values"],
    ["a record edited since", { ...update, fields: [now] }, "may have edited the record since"],
    ["a record that's gone", update, "The record no longer exists"],
    ["a delete that happened", { ...remove, looksApplied: "yes" }, "gone from the CRM"],
    ["a delete that didn't", { ...remove, looksApplied: "no" }, "still in the CRM"],
  ])("explains %s", (_name, value, text) => {
    expect(describeStuck(value)).toContain(text);
  });

  it("only offers --failed when dealgate never started writing", () => {
    const text = describeStuck({ ...update, started: false, looksApplied: "no" });
    expect(text).toContain("before it started writing");
    expect(text).toContain("dealgate resolve 7 --failed");
    expect(text).not.toContain("--applied");
  });
});

describe("log", () => {
  it("shows the latest entries, oldest first", async () => {
    useProject("demo");
    expect((await dealgate("log")).stdout).toBe("The audit log is empty.\n");

    await propose([moveStage]);
    await dealgate("approve", "1");
    const result = await dealgate("log");

    expect(result.stdout).toBe(
      [
        "When                  Event     By               Change  Details",
        "2026-12-01 09:02 UTC  proposed  sales-assistant  1       needs approval",
        "2026-12-01 09:04 UTC  approved  maya             1",
        "2026-12-01 09:08 UTC  applied   maya             1",
        "",
      ].join("\n"),
    );
    expect((await dealgate("log", "--limit", "1")).stdout).toContain("applied");
    expect((await dealgate("log", "--limit", "1")).stdout).not.toContain("proposed");
  });

  it("filters by change and prints JSON", async () => {
    useProject("demo");
    await propose([moveStage]);
    await propose([moveCloseDate]);

    const entries = JSON.parse((await dealgate("log", "--change", "2", "--json")).stdout);
    expect(entries.map((e: { event: string }) => e.event)).toEqual(["proposed", "applied"]);
    expect((await dealgate("log", "--limit", "0")).code).toBe(1);
  });
});

describe("mcp", () => {
  it("serves agents for the project until they disconnect", async () => {
    useProject("demo");
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    let stderr = "";
    const running = runCli(["mcp", "--agent", "pipeline-bot"], {
      stdout: () => {
        throw new Error("The MCP server must not write to stdout; it carries the protocol.");
      },
      stderr: (text) => {
        stderr += text;
      },
      cwd: dir,
      username: "maya",
      now,
      mcpTransport: () => serverSide,
    });

    const client = new Client({ name: "some-agent-app", version: "1.0.0" });
    await client.connect(clientSide);
    const result = await client.callTool({
      name: "propose_changes",
      arguments: { changes: [moveCloseDate] },
    });
    expect(result.isError).toBeFalsy();
    await client.close();

    expect(await running).toBe(0);
    expect(stderr).toContain("dealgate MCP server is running");
    expect((await readDemo("deals", "301"))?.fields.closedate).toBe("2027-01-15");
    expect((await dealgate("log")).stdout).toContain("pipeline-bot");
  });

  it("won't start without what it needs", async () => {
    expect((await dealgate("mcp")).stderr).toContain("There's no rules file");

    useProject("hubspot");
    expect(await dealgate("mcp")).toMatchObject({
      code: 1,
      stderr: expect.stringContaining("dealgate needs a HubSpot access token"),
    });

    expect((await dealgate("mcp", "--agent", " ")).stderr).toBe("--agent needs a name.\n");
  });
});

describe("the program", () => {
  it("prints help and its version", async () => {
    const help = await dealgate("--help");
    expect(help.code).toBe(0);
    for (const command of [
      "init",
      "check",
      "pending",
      "show",
      "approve",
      "reject",
      "undo",
      "log",
      "mcp",
    ]) {
      expect(help.stdout).toContain(command);
    }
    const { version } = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    );
    expect((await dealgate("--version")).stdout).toBe(`${version}\n`);
  });

  it("explains unknown commands", async () => {
    const result = await dealgate("aprove", "1");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown command 'aprove'");
  });

  it("works on another folder with --dir", async () => {
    const project = join(dir, "project");
    await dealgate("init", "--demo", "--dir", project);
    expect(existsSync(join(project, "dealgate.yaml"))).toBe(true);
    expect((await dealgate("check", "--dir", project)).code).toBe(0);
  });
});
