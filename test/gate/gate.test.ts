import { afterEach, describe, expect, it } from "vitest";
import type { Change, FieldValue } from "../../src/change.js";
import { CrmError, type CrmRecord, demoRecords, MemoryConnector } from "../../src/crm/index.js";
import { Gate, GateError } from "../../src/gate/index.js";
import { parsePolicy } from "../../src/policy/index.js";
import { Store } from "../../src/store/index.js";

const policy = parsePolicy(`
version: 1
crm: hubspot
objects:
  contacts:
    create: allow
    update:
      allow: [firstname, lastname, jobtitle, phone]
      approve: [email]
    delete: allow
  deals:
    create: approve
    update:
      allow: [closedate, amount, description]
      approve: [dealstage]
    delete: approve
rules:
  - name: big-deal
    when: { object: deals, field: amount, greaterThan: 10000 }
    decision: approve
  - name: people-close-deals
    when: { object: deals, field: dealstage, equals: closedwon }
    decision: deny
limits:
  maxChangesPerRequest: 3
`);

/** The fake CRM, counting writes and optionally failing them. */
class TestConnector extends MemoryConnector {
  writes = 0;
  failWith: string | undefined;

  override async create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    this.#write();
    return super.create(object, fields);
  }

  override async update(
    object: string,
    id: string,
    fields: Record<string, FieldValue>,
  ): Promise<CrmRecord> {
    this.#write();
    return super.update(object, id, fields);
  }

  override async delete(object: string, id: string): Promise<void> {
    this.#write();
    return super.delete(object, id);
  }

  #write(): void {
    this.writes++;
    if (this.failWith !== undefined) throw new Error(this.failWith);
  }
}

const stores: Store[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

function setup() {
  const crm = new TestConnector({ records: demoRecords() });
  const store = Store.inMemory();
  stores.push(store);
  return { crm, store, gate: new Gate({ policy, connector: crm, store }) };
}

const updateDeal = (fields: Record<string, FieldValue>, recordId = "301"): Change => ({
  action: "update",
  object: "deals",
  recordId,
  fields,
});
const updateContact = (fields: Record<string, FieldValue>, recordId = "101"): Change => ({
  action: "update",
  object: "contacts",
  recordId,
  fields,
});
const createContact: Change = {
  action: "create",
  object: "contacts",
  fields: { firstname: "Ada", lastname: "Lovelace" },
};

const agent = "sales-assistant";

describe("propose", () => {
  it("applies an allowed change right away", async () => {
    const { crm, store, gate } = setup();
    const result = await gate.propose({
      agent,
      changes: [updateDeal({ closedate: "2027-01-15" })],
    });

    expect(result).toMatchObject({ decision: "allow", dryRun: false, repeated: false });
    expect(result.changes[0]).toMatchObject({
      id: 1,
      status: "applied",
      recordId: "301",
      diff: [{ field: "closedate", before: "2026-12-15", after: "2027-01-15" }],
      error: null,
    });
    expect((await crm.get("deals", "301"))?.fields.closedate).toBe("2027-01-15");
    expect(store.getSnapshot(1)?.record.fields).toEqual({ closedate: "2026-12-15" });
    expect(store.listAudit().map((e) => [e.event, e.actor])).toEqual([
      ["proposed", agent],
      ["applied", agent],
    ]);
  });

  it("holds a change that needs approval, without writing it", async () => {
    const { crm, store, gate } = setup();
    const result = await gate.propose({
      agent,
      changes: [updateDeal({ dealstage: "decisionmakerboughtin" })],
    });

    expect(result.decision).toBe("approve");
    expect(result.changes[0]?.status).toBe("pending");
    expect(crm.writes).toBe(0);
    expect(store.getSnapshot(1)).toBeUndefined();
    expect(store.listAudit().map((e) => e.event)).toEqual(["proposed"]);
  });

  it("blocks a change the rules deny", async () => {
    const { crm, gate } = setup();
    const result = await gate.propose({ agent, changes: [updateDeal({ dealstage: "closedwon" })] });

    expect(result.decision).toBe("deny");
    expect(result.changes[0]?.status).toBe("denied");
    expect(result.changes[0]?.reasons.map((r) => r.rule)).toContain("people-close-deals");
    expect(crm.writes).toBe(0);
  });

  it("runs nothing from a request with a blocked change", async () => {
    const { crm, gate } = setup();
    const result = await gate.propose({
      agent,
      changes: [updateContact({ jobtitle: "COO" }), updateDeal({ dealstage: "closedwon" })],
    });

    expect(result.changes.map((c) => [c.decision, c.status])).toEqual([
      ["allow", "denied"],
      ["deny", "denied"],
    ]);
    expect(result.reasons.at(-1)?.message).toMatch(/^Nothing in this request was run/);
    expect(crm.writes).toBe(0);
  });

  it("applies allowed changes and holds the others, each on its own", async () => {
    const { crm, gate } = setup();
    const result = await gate.propose({
      agent,
      changes: [updateContact({ jobtitle: "COO" }), updateContact({ email: "maya@acme.example" })],
    });

    expect(result.changes.map((c) => c.status)).toEqual(["applied", "pending"]);
    expect((await crm.get("contacts", "101"))?.fields).toMatchObject({
      jobtitle: "COO",
      email: "maya.chen@acme.example",
    });
  });

  it("holds the whole request when it has more changes than the limit", async () => {
    const { crm, gate } = setup();
    const changes = ["101", "102", "103", "104"].map((id) =>
      updateContact({ jobtitle: "Buyer" }, id),
    );
    const result = await gate.propose({ agent, changes });

    expect(result.changes.map((c) => [c.decision, c.status])).toEqual(
      Array(4).fill(["allow", "pending"]),
    );
    expect(result.reasons[0]?.message).toMatch(/more than the limit of 3/);
    expect(crm.writes).toBe(0);
  });

  it("drops fields that wouldn't change before checking the rules", async () => {
    const { gate } = setup();
    // amount is already 20000. If it were checked, the big-deal rule would hold the change.
    const result = await gate.propose({
      agent,
      changes: [updateDeal({ amount: 20000, closedate: "2027-01-15" })],
    });

    expect(result.decision).toBe("allow");
    expect(result.changes[0]?.change).toEqual(updateDeal({ closedate: "2027-01-15" }));
  });

  it("creates records and reports the new ID", async () => {
    const { crm, store, gate } = setup();
    const result = await gate.propose({ agent, changes: [createContact] });

    expect(result.changes[0]).toMatchObject({ status: "applied", recordId: "1000" });
    expect((await crm.get("contacts", "1000"))?.fields).toEqual({
      firstname: "Ada",
      lastname: "Lovelace",
    });
    expect(store.listAudit().at(-1)?.details).toEqual({ recordId: "1000" });
  });

  it("deletes records, saving a full copy first", async () => {
    const { crm, store, gate } = setup();
    const original = await crm.get("contacts", "104");
    await gate.propose({
      agent,
      changes: [{ action: "delete", object: "contacts", recordId: "104" }],
    });

    expect(await crm.get("contacts", "104")).toBeUndefined();
    expect(store.getSnapshot(1)?.record).toEqual(original);
  });

  it("fails cleanly when a record doesn't exist, saving nothing", async () => {
    const { store, gate } = setup();
    const promise = gate.propose({
      agent,
      changes: [updateContact({ jobtitle: "COO" }), updateDeal({ closedate: "2027-01-15" }, "999")],
    });

    await expect(promise).rejects.toThrow(CrmError);
    await expect(promise).rejects.toThrow("There is no deals record with ID 999.");
    expect(store.listChanges()).toEqual([]);
    expect(store.listAudit()).toEqual([]);
  });

  it("fails cleanly for objects the CRM doesn't have", async () => {
    const { gate } = setup();
    await expect(
      gate.propose({ agent, changes: [{ action: "delete", object: "tickets", recordId: "1" }] }),
    ).rejects.toMatchObject({ code: "unknown_object" });
  });

  it("dry run: says what would happen without saving or writing anything", async () => {
    const { crm, store, gate } = setup();
    const result = await gate.propose({
      agent,
      dryRun: true,
      changes: [updateContact({ jobtitle: "COO" }), updateDeal({ amount: 50000 })],
    });

    expect(result).toMatchObject({ requestId: null, decision: "approve", dryRun: true });
    expect(result.changes.map((c) => [c.id, c.status, c.decision])).toEqual([
      [null, null, "allow"],
      [null, null, "approve"],
    ]);
    expect(result.changes[1]?.diff).toEqual([{ field: "amount", before: "20000", after: 50000 }]);
    expect(crm.writes).toBe(0);
    expect(store.listChanges()).toEqual([]);
    expect(store.listAudit()).toEqual([]);
  });

  it("returns the first result when a request ID is sent again", async () => {
    const { crm, store, gate } = setup();
    const input = { agent, requestId: "req-1", changes: [updateContact({ jobtitle: "COO" })] };

    const first = await gate.propose(input);
    const second = await gate.propose(input);

    expect(first.repeated).toBe(false);
    expect(second).toEqual({ ...first, repeated: true });
    expect(crm.writes).toBe(1);
    expect(store.listAudit()).toHaveLength(2);
  });

  it("records a CRM write that fails", async () => {
    const { crm, store, gate } = setup();
    crm.failWith = "HubSpot returned 502";
    const result = await gate.propose({ agent, changes: [updateContact({ jobtitle: "COO" })] });

    expect(result.changes[0]).toMatchObject({ status: "failed", error: "HubSpot returned 502" });
    expect(store.listAudit().map((e) => [e.event, e.details])).toEqual([
      ["proposed", { decision: "allow", status: "applying" }],
      ["failed", { error: "HubSpot returned 502" }],
    ]);
  });

  it("refuses an empty request or agent name", async () => {
    const { gate } = setup();
    await expect(gate.propose({ agent, changes: [] })).rejects.toThrow(GateError);
    await expect(gate.propose({ agent: " ", changes: [createContact] })).rejects.toMatchObject({
      code: "invalid_request",
    });
  });
});

describe("approve", () => {
  it("writes a waiting change and records who approved it", async () => {
    const { crm, store, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });

    const result = await gate.approve(1, "maya");

    expect(result.status).toBe("applied");
    expect(store.getChange(1)?.decidedBy).toBe("maya");
    expect((await crm.get("deals", "301"))?.fields.dealstage).toBe("decisionmakerboughtin");
    expect(store.getSnapshot(1)?.record.fields).toEqual({ dealstage: "contractsent" });
    expect(store.listAudit().map((e) => [e.event, e.actor])).toEqual([
      ["proposed", agent],
      ["approved", "maya"],
      ["applied", "maya"],
    ]);
  });

  it("writes nothing if the record changed since the agent asked", async () => {
    const { crm, store, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });
    await crm.update("deals", "301", { dealstage: "closedlost" }); // a person edits the deal

    const result = await gate.approve(1, "maya");

    expect(result.status).toBe("failed");
    expect(result.error).toBe(
      'The record changed after this change was proposed: deals.dealstage is now "closedlost" (it was "contractsent"). Nothing was written. Ask the agent to try again if the change is still wanted.',
    );
    expect((await crm.get("deals", "301"))?.fields.dealstage).toBe("closedlost");
    expect(store.listAudit().map((e) => e.event)).toEqual(["proposed", "approved", "failed"]);
  });

  it("doesn't show hidden fields' values when saying what changed since", async () => {
    // Agents read this message through get_change_status, so hidden values stay out of it.
    const { crm, store } = setup();
    const hiding = parsePolicy(
      "version: 1\ncrm: hubspot\nobjects:\n  contacts:\n    hidden: [EMAIL]\n    delete: approve\n",
    );
    const gate = new Gate({ policy: hiding, connector: crm, store });
    await gate.propose({
      agent,
      changes: [{ action: "delete", object: "contacts", recordId: "101" }],
    });
    await crm.update("contacts", "101", { email: "maya@new.example", jobtitle: "COO" });

    const result = await gate.approve(1, "maya");

    expect(result.error).toBe(
      `The record changed after this change was proposed: contacts.email has changed (it's hidden, so its value isn't shown); contacts.jobtitle is now "COO" (it was "VP Operations"). Nothing was written. Ask the agent to try again if the change is still wanted.`,
    );
    expect(await crm.get("contacts", "101")).toBeDefined();
  });

  it("writes nothing if the record was deleted since", async () => {
    const { crm, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });
    await crm.delete("deals", "301");

    const result = await gate.approve(1, "maya");
    expect(result).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/no longer exists/),
    });
  });

  it("approves a waiting create and reports the new ID", async () => {
    const { gate } = setup();
    await gate.propose({
      agent,
      changes: [{ action: "create", object: "deals", fields: { dealname: "New pilot" } }],
    });
    expect(await gate.approve(1, "maya")).toMatchObject({ status: "applied", recordId: "1000" });
  });

  it("only approves changes that are waiting", async () => {
    const { gate } = setup();
    await gate.propose({ agent, changes: [updateContact({ jobtitle: "COO" })] });
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });

    await expect(gate.approve(1, "maya")).rejects.toThrow(
      "Change 1 is already applied, so it can't be approved.",
    );
    await gate.approve(2, "maya");
    await expect(gate.approve(2, "liam")).rejects.toMatchObject({ code: "wrong_status" });
    await expect(gate.approve(99, "maya")).rejects.toThrow("There is no change 99.");
  });
});

describe("reject", () => {
  it("rejects a waiting change without writing it", async () => {
    const { crm, store, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });

    expect(gate.reject(1, "maya", "Not until the contract is signed").status).toBe("rejected");
    expect(crm.writes).toBe(0);
    expect(store.listAudit().at(-1)).toMatchObject({
      event: "rejected",
      actor: "maya",
      details: { note: "Not until the contract is signed" },
    });
    expect(() => gate.reject(1, "maya")).toThrow("Change 1 is rejected, so it can't be rejected.");
  });
});

describe("undo", () => {
  it("puts an update back", async () => {
    const { crm, store, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ closedate: "2027-01-15" })] });

    const result = await gate.undo(1, "maya");

    expect(result).toEqual({
      changeId: 1,
      restored: [{ field: "closedate", before: "2027-01-15", after: "2026-12-15" }],
      skipped: [],
    });
    expect((await crm.get("deals", "301"))?.fields.closedate).toBe("2026-12-15");
    expect(store.getChange(1)?.status).toBe("undone");
    expect(store.listAudit().at(-1)).toMatchObject({ event: "undone", actor: "maya" });
  });

  it("leaves fields a person changed since, and reports them", async () => {
    const { crm, gate } = setup();
    await gate.propose({
      agent,
      changes: [updateContact({ jobtitle: "COO", lastname: "Chen-Li" })],
    });
    await crm.update("contacts", "101", { jobtitle: "CEO" }); // a person edits one field

    const result = await gate.undo(1, "maya");

    expect(result.restored).toEqual([{ field: "lastname", before: "Chen-Li", after: "Chen" }]);
    expect(result.skipped).toEqual([{ field: "jobtitle", expected: "COO", current: "CEO" }]);
    expect((await crm.get("contacts", "101"))?.fields).toMatchObject({
      jobtitle: "CEO",
      lastname: "Chen",
    });
  });

  it("deletes a record dealgate created", async () => {
    const { crm, gate } = setup();
    await gate.propose({ agent, changes: [createContact] });

    expect(await gate.undo(1, "maya")).toMatchObject({ deletedRecordId: "1000" });
    expect(await crm.get("contacts", "1000")).toBeUndefined();
  });

  it("won't delete a created record that someone edited since", async () => {
    const { crm, store, gate } = setup();
    await gate.propose({ agent, changes: [createContact] });
    await crm.update("contacts", "1000", { firstname: "Augusta" });

    await expect(gate.undo(1, "maya")).rejects.toMatchObject({
      code: "edited_since",
      message: expect.stringMatching(/edited after dealgate created it \(firstname\)/),
    });
    expect(await crm.get("contacts", "1000")).toBeDefined();
    expect(store.getChange(1)?.status).toBe("applied");
  });

  it("re-creates a deleted record, which gets a new ID", async () => {
    const { crm, gate } = setup();
    const original = await crm.get("contacts", "104");
    await gate.propose({
      agent,
      changes: [{ action: "delete", object: "contacts", recordId: "104" }],
    });

    const result = await gate.undo(1, "maya");

    expect(result.recreatedRecordId).toBe("1000");
    const { phone: _emptyPhone, ...nonEmpty } = original?.fields ?? {};
    expect((await crm.get("contacts", "1000"))?.fields).toEqual(nonEmpty);
  });

  it("only undoes applied changes, once", async () => {
    const { gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ dealstage: "decisionmakerboughtin" })] });
    await expect(gate.undo(1, "maya")).rejects.toThrow(
      "Change 1 is waiting for approval, so it can't be undone.",
    );

    await gate.propose({ agent, changes: [updateDeal({ closedate: "2027-01-15" })] });
    await gate.undo(2, "maya");
    await expect(gate.undo(2, "maya")).rejects.toThrow("Change 2 is already undone");
  });

  it("reports a record that was deleted since", async () => {
    const { crm, gate } = setup();
    await gate.propose({ agent, changes: [updateDeal({ closedate: "2027-01-15" })] });
    await crm.delete("deals", "301");

    await expect(gate.undo(1, "maya")).rejects.toMatchObject({ code: "record_missing" });
  });
});
