import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CrmError,
  DemoConnector,
  demoCrmPathFor,
  demoRecords,
  MemoryConnector,
} from "../../src/crm/index.js";

let dir: string;
let opened: DemoConnector[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dealgate-demo-"));
  opened = [];
});

afterEach(() => {
  for (const crm of opened) {
    try {
      crm.close();
    } catch {
      // Already closed by the test.
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

function openDemo(path = demoCrmPathFor(dir)): DemoConnector {
  const crm = DemoConnector.open(path);
  opened.push(crm);
  return crm;
}

describe("DemoConnector", () => {
  it("starts with the same demo records as the in-memory fake", async () => {
    const demo = DemoConnector.inMemory();
    opened.push(demo);
    const memory = new MemoryConnector({ records: demoRecords() });

    for (const object of ["contacts", "companies", "deals"]) {
      expect(await demo.search(object)).toEqual(await memory.search(object));
    }
  });

  it("behaves like the in-memory fake for reads and writes", async () => {
    const demo = DemoConnector.inMemory();
    opened.push(demo);

    expect((await demo.get("deals", "301", ["amount", "hs_priority"]))?.fields).toEqual({
      amount: "20000",
      hs_priority: null,
    });
    expect(await demo.get("deals", "999")).toBeUndefined();
    expect((await demo.search("deals", { where: { amount: 8500 } })).map((r) => r.id)).toEqual([
      "302",
    ]);
    expect(await demo.search("deals", { limit: 2 })).toHaveLength(2);

    const created = await demo.create("deals", { dealname: "New", amount: 5000 });
    expect(created).toEqual({
      object: "deals",
      id: "1000",
      fields: { dealname: "New", amount: "5000" },
    });

    const updated = await demo.update("deals", "301", { amount: 50000, description: null });
    expect(updated.fields).toMatchObject({ dealname: "Acme Corp — renewal", amount: "50000" });

    await demo.delete("deals", "1000");
    expect(await demo.get("deals", "1000")).toBeUndefined();
  });

  it("reports unknown objects and missing records", async () => {
    const demo = DemoConnector.inMemory();
    opened.push(demo);

    await expect(demo.get("tickets", "1")).rejects.toThrow(CrmError);
    await expect(demo.create("constructor", {})).rejects.toMatchObject({ code: "unknown_object" });
    await expect(demo.update("deals", "999", { amount: 1 })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(demo.delete("deals", "999")).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps changes in its file between openings", async () => {
    const first = openDemo();
    await first.update("deals", "301", { dealstage: "closedwon" });
    const { id } = await first.create("contacts", { firstname: "Ada" });
    first.close();

    const second = openDemo();
    expect((await second.get("deals", "301"))?.fields.dealstage).toBe("closedwon");
    expect((await second.get("contacts", id))?.fields.firstname).toBe("Ada");
    // IDs keep counting rather than starting over.
    expect((await second.create("contacts", {})).id).toBe("1001");
  });

  it("lets two connections share one file", async () => {
    const server = openDemo();
    const cli = openDemo();

    await server.update("contacts", "101", { jobtitle: "COO" });
    expect((await cli.get("contacts", "101"))?.fields.jobtitle).toBe("COO");
    expect((await server.create("contacts", {})).id).toBe("1000");
    expect((await cli.create("contacts", {})).id).toBe("1001");
  });

  it("keeps a field named __proto__ as an ordinary field", async () => {
    const demo = DemoConnector.inMemory();
    opened.push(demo);
    const created = await demo.create("contacts", JSON.parse('{"__proto__": "x"}'));
    const read = await demo.get("contacts", created.id);
    expect(Object.keys(read?.fields ?? {})).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(read?.fields)).toBe(Object.prototype);
  });
});
