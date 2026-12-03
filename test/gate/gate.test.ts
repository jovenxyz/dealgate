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
      ["failed", { error: "HubSpot returned 502", mayBeApplied: true }],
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

describe("changes stuck while being applied", () => {
  const start = Date.parse("2026-12-03T09:00:00.000Z");

  /**
   * A CRM whose next write never answers, like a dealgate process that stopped partway. The
   * write itself still happens if `reachesCrm` is true.
   */
  class HangingConnector extends TestConnector {
    reachesCrm = true;
    hanging = true;

    override async create(object: string, fields: Record<string, FieldValue>) {
      return this.#hang(() => super.create(object, fields));
    }
    override async update(object: string, id: string, fields: Record<string, FieldValue>) {
      return this.#hang(() => super.update(object, id, fields));
    }
    override async delete(object: string, id: string) {
      return this.#hang(() => super.delete(object, id));
    }

    async #hang<T>(write: () => Promise<T>): Promise<T> {
      if (!this.hanging) return write();
      if (this.reachesCrm) await write();
      return new Promise<T>(() => {});
    }
  }

  function setupStuck() {
    const clock = { minutes: 0 };
    const crm = new HangingConnector({ records: demoRecords() });
    const store = Store.inMemory({ now: () => new Date(start + clock.minutes * 60_000) });
    stores.push(store);
    const gate = new Gate({ policy, connector: crm, store });

    /** Proposes changes, and "stops" dealgate while it's writing the first one. */
    const crash = async (changes: Change[], reachesCrm = true) => {
      crm.reachesCrm = reachesCrm;
      void gate.propose({ agent, changes });
      await new Promise((resolve) => setTimeout(resolve, 5));
      crm.hanging = false;
      clock.minutes += 5;
    };
    return { clock, crm, store, gate, crash };
  }

  const moveDate = updateDeal({ closedate: "2027-01-15" });

  it("count as stuck only after 5 minutes", async () => {
    const { clock, store, gate, crash } = setupStuck();
    await crash([moveDate]);
    const change = store.getChange(1);
    if (change === undefined) throw new Error("The change wasn't saved.");
    expect(change.status).toBe("applying");
    expect(store.isStuck(change)).toBe(true);

    clock.minutes = 4;
    expect(store.isStuck(change)).toBe(false);
    for (const attempt of [gate.inspectStuck(1), gate.resolve(1, "maya", { outcome: "failed" })]) {
      await expect(attempt).rejects.toMatchObject({
        code: "wrong_status",
        message: expect.stringContaining("may still be writing change 1"),
      });
    }
  });

  it("show whether the CRM has an update", async () => {
    const written = setupStuck();
    await written.crash([moveDate]);
    expect(await written.gate.inspectStuck(1)).toMatchObject({
      started: true,
      looksApplied: "yes",
      fields: [
        { field: "closedate", before: "2026-12-15", after: "2027-01-15", current: "2027-01-15" },
      ],
    });

    const notWritten = setupStuck();
    await notWritten.crash([moveDate], false);
    expect((await notWritten.gate.inspectStuck(1)).looksApplied).toBe("no");

    await notWritten.crm.update("deals", "301", { closedate: "2027-03-01" });
    expect((await notWritten.gate.inspectStuck(1)).looksApplied).toBe("unclear");

    await notWritten.crm.delete("deals", "301");
    expect(await notWritten.gate.inspectStuck(1)).toMatchObject({
      looksApplied: "unclear",
      fields: [],
    });
  });

  it("can be marked applied, and then undone", async () => {
    const { crm, store, gate, crash } = setupStuck();
    await crash([moveDate]);

    const result = await gate.resolve(1, "maya", { outcome: "applied" });

    expect(result).toMatchObject({ status: "applied", error: null });
    expect(store.listAudit({ changeId: 1 }).at(-1)).toMatchObject({
      event: "applied",
      actor: "maya",
      details: { resolved: true },
    });
    await gate.undo(1, "maya");
    expect((await crm.get("deals", "301"))?.fields.closedate).toBe("2026-12-15");
  });

  it("can be marked failed, without writing anything", async () => {
    const { crm, store, gate, crash } = setupStuck();
    await crash([moveDate], false);
    const writes = crm.writes;

    const result = await gate.resolve(1, "maya", { outcome: "failed" });

    expect(result.status).toBe("failed");
    expect(result.error).toContain("this change isn't in the CRM");
    expect(crm.writes).toBe(writes);
    expect(store.listAudit({ changeId: 1 }).at(-1)).toMatchObject({
      event: "failed",
      actor: "maya",
      details: { resolved: true },
    });
    await expect(gate.resolve(1, "liam", { outcome: "applied" })).rejects.toMatchObject({
      code: "wrong_status",
      message: "Change 1 is failed, so it can't be resolved.",
    });
  });

  it("can't be marked applied if dealgate hadn't started writing them", async () => {
    const { gate, crash } = setupStuck();
    // dealgate stops on the first change, so the second is stuck too, but was never written.
    await crash([moveDate, updateContact({ jobtitle: "CFO" })]);

    expect(await gate.inspectStuck(2)).toMatchObject({ started: false, looksApplied: "no" });
    await expect(gate.resolve(2, "maya", { outcome: "applied" })).rejects.toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("before it started writing change 2"),
    });
    expect((await gate.resolve(2, "maya", { outcome: "failed" })).status).toBe("failed");
  });

  it("need the new record's ID to mark a create applied", async () => {
    const { crm, gate, crash } = setupStuck();
    await crash([createContact]);

    const check = await gate.inspectStuck(1);
    expect(check).toMatchObject({ looksApplied: "unclear", matchedOn: ["firstname", "lastname"] });
    const [recordId] = check.similarRecordIds;
    if (recordId === undefined) throw new Error("The new record wasn't found.");

    await expect(gate.resolve(1, "maya", { outcome: "applied" })).rejects.toMatchObject({
      code: "invalid_request",
    });
    await expect(
      gate.resolve(1, "maya", { outcome: "applied", recordId: "999999" }),
    ).rejects.toMatchObject({ code: "record_missing" });

    const result = await gate.resolve(1, "maya", { outcome: "applied", recordId });
    expect(result).toMatchObject({ status: "applied", recordId });
    await gate.undo(1, "maya");
    expect(await crm.get("contacts", recordId)).toBeUndefined();
  });

  it("search for a created record by a few text fields, without dates", async () => {
    const { gate, crash } = setupStuck();
    await crash([
      {
        action: "create",
        object: "contacts",
        fields: { since: "2026-12-01", age: 36, a: "1", b: "2", c: "3", d: "4" },
      },
    ]);
    expect((await gate.inspectStuck(1)).matchedOn).toEqual(["a", "b", "c"]);
  });

  it("only count a delete as applied once the record is gone", async () => {
    const remove: Change = { action: "delete", object: "contacts", recordId: "104" };
    const gone = setupStuck();
    await gone.crash([remove]);
    expect((await gone.gate.inspectStuck(1)).looksApplied).toBe("yes");
    expect((await gone.gate.resolve(1, "maya", { outcome: "applied" })).status).toBe("applied");
    expect((await gone.gate.undo(1, "maya")).recreatedRecordId).toBeDefined();

    const there = setupStuck();
    await there.crash([remove], false);
    expect((await there.gate.inspectStuck(1)).looksApplied).toBe("no");
    await expect(there.gate.resolve(1, "maya", { outcome: "applied" })).rejects.toMatchObject({
      message: expect.stringContaining("104 still exists"),
    });
  });

  it("are only settled once when two people act at the same time", async () => {
    const { store, gate, crash } = setupStuck();
    await crash([{ action: "delete", object: "contacts", recordId: "104" }]);

    // Marking a delete applied reads the CRM first, so the other answer gets in before it.
    const [applied, failed] = await Promise.allSettled([
      gate.resolve(1, "maya", { outcome: "applied" }),
      gate.resolve(1, "liam", { outcome: "failed" }),
    ]);

    expect(failed.status).toBe("fulfilled");
    expect(applied).toMatchObject({ status: "rejected", reason: { code: "wrong_status" } });
    expect(store.listAudit({ changeId: 1 }).map((e) => e.event)).toEqual(["proposed", "failed"]);
  });

  it("refuse a record ID for anything but a create", async () => {
    const { gate, crash } = setupStuck();
    await crash([moveDate]);
    await expect(
      gate.resolve(1, "maya", { outcome: "applied", recordId: "302" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("aren't written by a slow process after a person marked them failed", async () => {
    const { clock, crm, store, gate } = setupStuck();
    crm.hanging = false;
    const waiting = await gate.propose({
      agent,
      changes: [updateDeal({ dealstage: "decisionmakerboughtin" })],
    });
    expect(waiting.changes[0]?.status).toBe("pending");

    // The approval is slow to read the record. Meanwhile, a person settles the change.
    let answer = () => {};
    const slow = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const read = crm.get.bind(crm);
    crm.get = async (...args) => {
      await slow;
      return read(...args);
    };
    const approval = gate.approve(1, "liam");
    clock.minutes += 5;
    await gate.resolve(1, "maya", { outcome: "failed" });
    answer();

    expect((await approval).status).toBe("failed");
    expect(crm.writes).toBe(0);
    expect(store.getSnapshot(1)).toBeUndefined();
    expect(store.listAudit({ changeId: 1 }).map((e) => e.event)).toEqual([
      "proposed",
      "approved",
      "failed",
    ]);
  });

  it("include a write the CRM never answered, with no 5-minute wait", async () => {
    const { crm, store, gate } = setup();
    const update = crm.update.bind(crm);
    crm.update = async (...args) => {
      await update(...args);
      throw new CrmError("unavailable", "The CRM didn't answer in time.");
    };
    const [change] = (await gate.propose({ agent, changes: [moveDate] })).changes;
    crm.update = update;
    expect(change).toMatchObject({ status: "failed", error: "The CRM didn't answer in time." });

    expect((await gate.inspectStuck(1)).looksApplied).toBe("yes");
    const result = await gate.resolve(1, "maya", { outcome: "applied" });
    expect(result).toMatchObject({ status: "applied", error: null });

    await gate.undo(1, "maya");
    expect((await crm.get("deals", "301"))?.fields.closedate).toBe("2026-12-15");
    expect(store.listAudit({ changeId: 1 }).map((e) => e.event)).toEqual([
      "proposed",
      "failed",
      "applied",
      "undone",
    ]);
  });

  it("are settled for good once marked failed", async () => {
    const { crm, store, gate } = setup();
    crm.failWith = "The connection was lost";
    await gate.propose({ agent, changes: [moveDate] });

    await gate.resolve(1, "maya", { outcome: "failed" });

    const change = store.getChange(1);
    if (change === undefined) throw new Error("The change wasn't saved.");
    expect(store.isStuck(change)).toBe(false);
    await expect(gate.resolve(1, "maya", { outcome: "applied" })).rejects.toMatchObject({
      code: "wrong_status",
    });
  });

  it("include a write dealgate made but couldn't record", async () => {
    const { store, gate } = setup();
    const setStatus = store.setStatus.bind(store);
    store.setStatus = (id, update) => {
      if (update.to === "applied") throw new Error("database is locked");
      return setStatus(id, update);
    };
    await gate.propose({ agent, changes: [moveDate] });
    store.setStatus = setStatus;

    expect(await gate.inspectStuck(1)).toMatchObject({ started: true, looksApplied: "yes" });
  });

  it("don't include a write the CRM refused, or one that failed before writing", async () => {
    const refused = setup();
    refused.crm.update = async () => {
      throw new CrmError("rejected", "That field can't be written.");
    };
    await refused.gate.propose({ agent, changes: [moveDate] });

    const unread = setup();
    await unread.gate.propose({
      agent,
      changes: [updateDeal({ dealstage: "decisionmakerboughtin" })],
    });
    unread.crm.get = async () => {
      throw new CrmError("unavailable", "The CRM couldn't be reached.");
    };
    await unread.gate.approve(1, "maya");

    for (const { store, gate } of [refused, unread]) {
      expect(store.getChange(1)?.status).toBe("failed");
      await expect(gate.inspectStuck(1)).rejects.toMatchObject({
        message: "Change 1 is failed, so it can't be resolved.",
      });
    }
  });

  it("start the 5 minutes again when the write itself starts", async () => {
    const { clock, crm, store, gate } = setupStuck();
    const read = crm.get.bind(crm);
    const waiting = gate.propose({
      agent,
      changes: [updateDeal({ dealstage: "decisionmakerboughtin" })],
    });
    await waiting;
    crm.get = async (...args) => {
      clock.minutes += 4;
      return read(...args);
    };
    void gate.approve(1, "liam");
    await new Promise((resolve) => setTimeout(resolve, 5));

    clock.minutes += 4;
    const change = store.getChange(1);
    if (change === undefined) throw new Error("The change wasn't saved.");
    expect(change.status).toBe("applying");
    expect(store.isStuck(change)).toBe(false);
  });
});
