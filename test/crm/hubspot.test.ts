import { describe, expect, it } from "vitest";
import { CrmError, HubSpotConnector } from "../../src/crm/index.js";
import { Gate } from "../../src/gate/index.js";
import { parsePolicy } from "../../src/policy/index.js";
import { Store } from "../../src/store/index.js";
import { fakeHubSpot, fakeToken, json } from "./fake-hubspot.js";

function setup(options: { token?: string; timeoutMs?: number } = {}) {
  const hubspot = fakeHubSpot();
  const waits: number[] = [];
  const crm = new HubSpotConnector({
    token: options.token ?? fakeToken,
    fetch: hubspot.fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  return { hubspot, crm, waits };
}

describe("HubSpotConnector: reading", () => {
  it("sends the token in the Authorization header, never in the URL", async () => {
    const { crm, hubspot } = setup();
    await crm.get("contacts", "101", ["firstname"]);

    expect(hubspot.calls).toEqual([
      {
        method: "GET",
        path: "/crm/v3/objects/contacts/101?properties=firstname",
        body: undefined,
        authorization: `Bearer ${fakeToken}`,
      },
    ]);
  });

  it("gets the asked-for fields, with null for ones the record doesn't have", async () => {
    const { crm } = setup();
    expect(await crm.get("deals", "301", ["amount", "closedate", "nosuchfield"])).toEqual({
      object: "deals",
      id: "301",
      fields: { amount: "20000", closedate: null, nosuchfield: null },
    });
  });

  it("returns undefined for a missing record, and for IDs HubSpot can't have", async () => {
    const { crm, hubspot } = setup();
    expect(await crm.get("deals", "999", ["amount"])).toBeUndefined();
    expect(await crm.get("deals", "../properties/deals", ["amount"])).toBeUndefined();
    expect(hubspot.calls).toHaveLength(1);
  });

  it("gets a whole record as its writable fields, asking HubSpot for the field list once", async () => {
    const { crm, hubspot } = setup();
    const record = await crm.get("contacts", "101");

    expect(record?.fields).toEqual({
      email: "maya.chen@acme.example",
      firstname: "Maya",
      jobtitle: "VP Operations",
      lastname: "Chen",
    });
    await crm.get("contacts", "101");
    expect(hubspot.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /crm/v3/properties/contacts",
      "POST /crm/v3/objects/contacts/batch/read",
      "POST /crm/v3/objects/contacts/batch/read",
    ]);
    expect(await crm.get("contacts", "999")).toBeUndefined();
  });

  it("searches with exact values and 'has no value', in ID order", async () => {
    const { crm, hubspot } = setup();
    const results = await crm.search("deals", { where: { closedate: null, amount: 8500 } });

    expect(results.map((r) => r.id)).toEqual(["302"]);
    expect(hubspot.calls[0]?.body).toEqual({
      filterGroups: [
        {
          filters: [
            { propertyName: "closedate", operator: "NOT_HAS_PROPERTY" },
            { propertyName: "amount", operator: "EQ", value: "8500" },
          ],
        },
      ],
      sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
      limit: 100,
    });
    expect((await crm.search("deals")).map((r) => r.id)).toEqual(["301", "302"]);
    expect(await crm.search("deals", { limit: 0 })).toEqual([]);
  });
});

describe("HubSpotConnector: writing", () => {
  it("creates records, sending every value as text", async () => {
    const { crm, hubspot } = setup();
    const created = await crm.create("deals", { dealname: "New", amount: 5000, closedate: null });

    expect(created.id).toBe("5000");
    expect(hubspot.calls[0]?.body).toEqual({
      properties: { dealname: "New", amount: "5000", closedate: "" },
    });
  });

  it("updates records, clearing fields with an empty string", async () => {
    const { crm, hubspot } = setup();
    await crm.update("deals", "301", { amount: null, dealstage: "closedlost" });

    expect(hubspot.calls[0]).toMatchObject({
      method: "PATCH",
      path: "/crm/v3/objects/deals/301",
      body: { properties: { amount: "", dealstage: "closedlost" } },
    });
    expect(hubspot.records.get("deals")?.get("301")).toMatchObject({
      amount: null,
      dealstage: "closedlost",
    });
  });

  it("deletes records", async () => {
    const { crm, hubspot } = setup();
    await crm.delete("deals", "302");
    expect(hubspot.records.get("deals")?.has("302")).toBe(false);
  });

  it("reports updates and deletes of records that don't exist", async () => {
    const { crm } = setup();
    await expect(crm.update("deals", "999", { amount: 1 })).rejects.toMatchObject({
      code: "not_found",
      message: "There is no deals record with ID 999.",
    });
    await expect(crm.delete("deals", "999")).rejects.toMatchObject({ code: "not_found" });
    await expect(crm.delete("deals", "1/../2")).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("HubSpotConnector: problems", () => {
  it("refuses object names that could change the request's path, without sending it", async () => {
    const { crm, hubspot } = setup();
    for (const object of ["../properties", "deals/301", "deals?x=1", ""]) {
      await expect(crm.get(object, "1", ["a"])).rejects.toMatchObject({ code: "unknown_object" });
    }
    expect(hubspot.calls).toEqual([]);
  });

  it("reports objects HubSpot doesn't know", async () => {
    const { crm } = setup();
    await expect(crm.search("tickets")).rejects.toMatchObject({
      code: "unknown_object",
      message: expect.stringContaining("Unable to infer object type from: tickets"),
    });
  });

  it("explains a rejected token without repeating it", async () => {
    const { crm } = setup({ token: "wrong-token-value" });
    const error = await crm.get("deals", "301", ["amount"]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CrmError);
    expect(error).toMatchObject({ code: "unauthorized" });
    expect((error as Error).message).toContain("HUBSPOT_TOKEN");
    expect((error as Error).message).not.toContain("wrong-token-value");
  });

  it("refuses an empty token", () => {
    expect(() => new HubSpotConnector({ token: "  " })).toThrow(
      "The HubSpot access token is empty.",
    );
  });

  it("passes on what HubSpot says about missing scopes and invalid values", async () => {
    const { crm, hubspot } = setup();
    hubspot.script(
      json(403, {
        status: "error",
        message: "This app hasn't been granted all required scopes: crm.objects.deals.write",
        category: "MISSING_SCOPES",
      }),
    );
    await expect(crm.update("deals", "301", { amount: 1 })).rejects.toMatchObject({
      code: "forbidden",
      message: expect.stringContaining("crm.objects.deals.write"),
    });

    await expect(crm.create("deals", { hs_object_id: "7" })).rejects.toMatchObject({
      code: "rejected",
      message:
        "HubSpot refused the request. HubSpot says: Property values were not valid: hs_object_id can't be set (HubSpot reference corr-invalid)",
    });
  });
});

describe("HubSpotConnector: retries", () => {
  it("waits as long as HubSpot asks after 'too many requests', then tries again", async () => {
    const { crm, hubspot, waits } = setup();
    hubspot.script(json(429, { status: "error" }, { "retry-after": "2" }));

    expect((await crm.get("deals", "301", ["amount"]))?.fields.amount).toBe("20000");
    expect(waits).toEqual([2000]);
  });

  it("retries a write after 'too many requests', since HubSpot didn't run it", async () => {
    const { crm, hubspot, waits } = setup();
    hubspot.script(json(429, { status: "error" }));

    await crm.update("deals", "301", { amount: 1 });
    expect(waits).toEqual([1000]);
    expect(hubspot.records.get("deals")?.get("301")?.amount).toBe("1");
  });

  it("gives up after three tries, or straight away if HubSpot asks for a long wait", async () => {
    const { crm, hubspot, waits } = setup();
    hubspot.script(json(429, {}), json(429, {}), json(429, {}));
    await expect(crm.get("deals", "301", ["amount"])).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(waits).toEqual([1000, 2000]);

    hubspot.script(json(429, {}, { "retry-after": "3600" }));
    await expect(crm.get("deals", "301", ["amount"])).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(waits).toEqual([1000, 2000]);
  });

  it("retries reads after server errors and network problems", async () => {
    const { crm, hubspot } = setup();
    hubspot.script(json(502, {}), "network-error");
    expect((await crm.get("deals", "301", ["amount"]))?.fields.amount).toBe("20000");

    hubspot.script(json(500, {}), json(500, {}), json(500, {}));
    await expect(crm.search("deals")).rejects.toMatchObject({
      code: "unavailable",
      message: "HubSpot had a problem (status 500). Try again shortly.",
    });
  });

  it("never retries a write after a server error or network problem, because it may have happened", async () => {
    const { crm, hubspot } = setup();
    hubspot.script(json(502, {}));
    await expect(crm.create("contacts", { firstname: "Ada" })).rejects.toMatchObject({
      code: "unavailable",
      message:
        "HubSpot had a problem (status 502), so dealgate can't tell whether the change was made. Check HubSpot before trying again.",
    });

    hubspot.script("network-error");
    await expect(crm.delete("deals", "301")).rejects.toMatchObject({ code: "unavailable" });
    expect(hubspot.calls.filter((c) => c.method !== "GET")).toHaveLength(2);
  });

  it("stops waiting when HubSpot doesn't answer in time", async () => {
    const { crm, hubspot } = setup({ timeoutMs: 20 });
    hubspot.script("hang");
    await expect(crm.update("deals", "301", { amount: 1 })).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringMatching(/^HubSpot didn't answer in time, so dealgate can't tell/),
    });
  });
});

describe("HubSpotConnector with the gate", () => {
  const policy = parsePolicy(`
version: 1
crm: hubspot
objects:
  contacts:
    delete: allow
  deals:
    update:
      allow: [closedate]
      approve: [dealstage]
`);

  it("applies, approves and undoes changes in HubSpot", async () => {
    const { crm, hubspot } = setup();
    const store = Store.inMemory();
    const gate = new Gate({ policy, connector: crm, store });

    const result = await gate.propose({
      agent: "sales-assistant",
      changes: [
        { action: "update", object: "deals", recordId: "301", fields: { closedate: "2027-01-15" } },
        { action: "update", object: "deals", recordId: "301", fields: { dealstage: "closedlost" } },
      ],
    });
    expect(result.changes.map((c) => c.status)).toEqual(["applied", "pending"]);
    expect((await gate.approve(2, "maya")).status).toBe("applied");
    expect(hubspot.records.get("deals")?.get("301")).toMatchObject({
      closedate: "2027-01-15",
      dealstage: "closedlost",
    });

    await gate.undo(1, "maya");
    expect(hubspot.records.get("deals")?.get("301")?.closedate).toBeNull();
    store.close();
  });

  it("re-creates a deleted record from its writable fields only", async () => {
    const { crm, hubspot } = setup();
    const store = Store.inMemory();
    const gate = new Gate({ policy, connector: crm, store });

    await gate.propose({
      agent: "sales-assistant",
      changes: [{ action: "delete", object: "contacts", recordId: "101" }],
    });
    const undone = await gate.undo(1, "maya");

    expect(undone.recreatedRecordId).toBe("5000");
    const create = hubspot.calls.find(
      (c) => c.method === "POST" && c.path === "/crm/v3/objects/contacts",
    );
    expect(create?.body).toEqual({
      properties: {
        email: "maya.chen@acme.example",
        firstname: "Maya",
        jobtitle: "VP Operations",
        lastname: "Chen",
      },
    });
    store.close();
  });
});
