import { describe, expect, it } from "vitest";
import { CrmError, demoRecords, MemoryConnector } from "../../src/crm/index.js";

const demo = () => new MemoryConnector({ records: demoRecords() });

describe("MemoryConnector: reading", () => {
  it("gets a record by ID", async () => {
    const deal = await demo().get("deals", "301");
    expect(deal).toEqual({
      object: "deals",
      id: "301",
      fields: {
        dealname: "Acme Corp — renewal",
        amount: "20000",
        dealstage: "contractsent",
        closedate: "2026-12-15",
        pipeline: "default",
        description: null,
      },
    });
  });

  it("returns only the requested fields, with null for ones the record doesn't have", async () => {
    const deal = await demo().get("deals", "301", ["amount", "hs_priority"]);
    expect(deal?.fields).toEqual({ amount: "20000", hs_priority: null });
  });

  it("returns undefined for a record that doesn't exist", async () => {
    expect(await demo().get("deals", "999")).toBeUndefined();
  });

  it("returns copies, so changing them doesn't change the CRM", async () => {
    const crm = demo();
    const deal = await crm.get("deals", "301");
    if (deal) deal.fields.amount = "1";
    expect((await crm.get("deals", "301"))?.fields.amount).toBe("20000");
  });

  it("rejects objects it doesn't have", async () => {
    const crm = demo();
    await expect(crm.get("tickets", "1")).rejects.toThrow(CrmError);
    await expect(crm.search("tickets")).rejects.toMatchObject({
      code: "unknown_object",
      message: 'This CRM has no object "tickets" (it has contacts, companies, deals).',
    });
    // Built-in property names aren't objects either.
    await expect(crm.get("constructor", "1")).rejects.toMatchObject({ code: "unknown_object" });
  });
});

describe("MemoryConnector: search", () => {
  it("returns every record of an object in ID order", async () => {
    const ids = (await demo().search("deals")).map((r) => r.id);
    expect(ids).toEqual(["301", "302", "303", "304"]);
  });

  it("matches exact field values, treating numbers and text alike", async () => {
    const crm = demo();
    expect(
      (await crm.search("contacts", { where: { lifecyclestage: "customer" } })).map((r) => r.id),
    ).toEqual(["101", "104"]);
    expect((await crm.search("deals", { where: { amount: 8500 } })).map((r) => r.id)).toEqual([
      "302",
    ]);
    expect(await crm.search("deals", { where: { dealstage: "nope" } })).toEqual([]);
  });

  it("matches empty fields with null", async () => {
    const results = await demo().search("contacts", { where: { phone: null } });
    expect(results).toHaveLength(4);
  });

  it("stops at the limit", async () => {
    expect(await demo().search("deals", { limit: 2 })).toHaveLength(2);
  });

  it("sorts numeric IDs by number", async () => {
    const crm = new MemoryConnector({
      records: ["10", "9", "100"].map((id) => ({ object: "notes", id, fields: {} })),
    });
    expect((await crm.search("notes")).map((r) => r.id)).toEqual(["9", "10", "100"]);
  });
});

describe("MemoryConnector: writing", () => {
  it("creates a record with a new ID, storing numbers and true/false as text", async () => {
    const crm = demo();
    const created = await crm.create("deals", {
      dealname: "New",
      amount: 5000,
      hs_is_closed: false,
    });
    expect(created).toEqual({
      object: "deals",
      id: "1000",
      fields: { dealname: "New", amount: "5000", hs_is_closed: "false" },
    });
    expect(await crm.get("deals", "1000")).toEqual(created);
    expect((await crm.create("deals", {})).id).toBe("1001");
  });

  it("starts new IDs after the highest numeric ID it was given", async () => {
    const crm = new MemoryConnector({ records: [{ object: "deals", id: "5000", fields: {} }] });
    expect((await crm.create("deals", {})).id).toBe("5001");
  });

  it("updates only the given fields and returns the whole record", async () => {
    const crm = demo();
    const updated = await crm.update("deals", "301", { amount: 50000, description: "Signed" });
    expect(updated.fields).toMatchObject({
      dealname: "Acme Corp — renewal",
      amount: "50000",
      description: "Signed",
    });
    expect(await crm.get("deals", "301")).toEqual(updated);
  });

  it("clears a field set to null", async () => {
    const crm = demo();
    await crm.update("deals", "301", { amount: null });
    expect((await crm.get("deals", "301"))?.fields.amount).toBeNull();
  });

  it("deletes a record", async () => {
    const crm = demo();
    await crm.delete("deals", "301");
    expect(await crm.get("deals", "301")).toBeUndefined();
  });

  it("reports updates and deletes of records that don't exist", async () => {
    const crm = demo();
    await expect(crm.update("deals", "999", { amount: 1 })).rejects.toMatchObject({
      code: "not_found",
      message: "There is no deals record with ID 999.",
    });
    await expect(crm.delete("deals", "999")).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps a field named __proto__ as an ordinary field", async () => {
    const crm = demo();
    const created = await crm.create(
      "contacts",
      JSON.parse('{"__proto__": "x", "firstname": "Ada"}'),
    );
    expect(Object.keys(created.fields)).toEqual(["__proto__", "firstname"]);
    expect(Object.getPrototypeOf(created.fields)).toBe(Object.prototype);
    const picked = await crm.get("contacts", created.id, ["__proto__"]);
    expect(Object.keys(picked?.fields ?? {})).toEqual(["__proto__"]);
  });

  it("refuses duplicate records at startup", () => {
    const record = { object: "deals", id: "1", fields: {} };
    expect(() => new MemoryConnector({ records: [record, record] })).toThrow(
      "Duplicate record deals/1",
    );
  });
});

describe("demoRecords", () => {
  it("returns fresh copies each time", () => {
    const first = demoRecords();
    const second = demoRecords();
    expect(first).toEqual(second);
    expect(first[0]).not.toBe(second[0]);
  });

  it("uses only reserved example email domains", () => {
    const emails = demoRecords()
      .map((r) => r.fields.email)
      .filter((email): email is string => typeof email === "string");
    expect(emails.length).toBeGreaterThan(0);
    for (const email of emails) expect(email).toMatch(/@[a-z]+\.example$/);
  });
});
