import { describe, expect, it } from "vitest";
import type { CrmRecord } from "../src/crm/index.js";
import { CrmError } from "../src/crm/index.js";
import { diffChange, sameValue } from "../src/diff.js";
import { evaluateChange, parsePolicy } from "../src/policy/index.js";

const deal: CrmRecord = {
  object: "deals",
  id: "301",
  fields: {
    dealname: "Acme Corp — renewal",
    amount: "20000",
    dealstage: "contractsent",
    description: null,
  },
};

describe("sameValue", () => {
  it("matches numbers and true/false with their text form", () => {
    expect(sameValue(50000, "50000")).toBe(true);
    expect(sameValue(true, "true")).toBe(true);
  });

  it("treats empty text, null and missing as the same", () => {
    expect(sameValue("", null)).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
  });

  it("compares text exactly, keeping leading zeros and case", () => {
    expect(sameValue("0123", "123")).toBe(false);
    expect(sameValue("50000.00", 50000)).toBe(false);
    expect(sameValue("Acme", "acme")).toBe(false);
  });
});

describe("diffChange: updates", () => {
  it("lists before and after for fields that change", () => {
    const diff = diffChange(
      {
        action: "update",
        object: "deals",
        recordId: "301",
        fields: { dealstage: "closedwon", amount: 50000 },
      },
      deal,
    );
    expect(diff.fields).toEqual([
      { field: "dealstage", before: "contractsent", after: "closedwon" },
      { field: "amount", before: "20000", after: 50000 },
    ]);
  });

  it("drops fields that already have the requested value", () => {
    const diff = diffChange(
      {
        action: "update",
        object: "deals",
        recordId: "301",
        fields: { amount: 20000, description: "", dealstage: "closedwon" },
      },
      deal,
    );
    expect(diff.change).toEqual({
      action: "update",
      object: "deals",
      recordId: "301",
      fields: { dealstage: "closedwon" },
    });
    expect(diff.fields.map((f) => f.field)).toEqual(["dealstage"]);
  });

  it("returns no fields when nothing would change", () => {
    const diff = diffChange(
      { action: "update", object: "deals", recordId: "301", fields: { amount: "20000" } },
      deal,
    );
    expect(diff.fields).toEqual([]);
    expect(diff.change).toMatchObject({ fields: {} });
  });

  it("treats fields the record doesn't have as empty", () => {
    const diff = diffChange(
      {
        action: "update",
        object: "deals",
        recordId: "301",
        fields: { closedate: "2027-01-01", hs_note: null },
      },
      deal,
    );
    expect(diff.fields).toEqual([{ field: "closedate", before: null, after: "2027-01-01" }]);
  });

  it("can clear a field", () => {
    const diff = diffChange(
      { action: "update", object: "deals", recordId: "301", fields: { amount: null } },
      deal,
    );
    expect(diff.fields).toEqual([{ field: "amount", before: "20000", after: null }]);
  });

  it("isn't fooled by a field named after a built-in property", () => {
    const fields = JSON.parse('{"__proto__": "x", "constructor": "y"}');
    const diff = diffChange({ action: "update", object: "deals", recordId: "301", fields }, deal);
    expect(diff.fields).toEqual([
      { field: "__proto__", before: null, after: "x" },
      { field: "constructor", before: null, after: "y" },
    ]);
    expect(Object.keys(diff.change.action === "update" ? diff.change.fields : {})).toEqual([
      "__proto__",
      "constructor",
    ]);
  });
});

describe("diffChange: creates and deletes", () => {
  it("shows a create as every non-empty field going from empty to its value", () => {
    const diff = diffChange(
      {
        action: "create",
        object: "contacts",
        fields: { firstname: "Ada", phone: "", jobtitle: null },
      },
      undefined,
    );
    expect(diff.fields).toEqual([{ field: "firstname", before: null, after: "Ada" }]);
    expect(diff.change).toEqual({
      action: "create",
      object: "contacts",
      fields: { firstname: "Ada" },
    });
  });

  it("shows a delete as every non-empty field being cleared", () => {
    const diff = diffChange({ action: "delete", object: "deals", recordId: "301" }, deal);
    expect(diff.fields).toEqual([
      { field: "dealname", before: "Acme Corp — renewal", after: null },
      { field: "amount", before: "20000", after: null },
      { field: "dealstage", before: "contractsent", after: null },
    ]);
  });
});

describe("diffChange: wrong or missing records", () => {
  it("reports a record that doesn't exist", () => {
    const change = {
      action: "update",
      object: "deals",
      recordId: "999",
      fields: { amount: 1 },
    } as const;
    expect(() => diffChange(change, undefined)).toThrow(CrmError);
    expect(() => diffChange(change, undefined)).toThrow("There is no deals record with ID 999.");
  });

  it("refuses a record that doesn't match the change", () => {
    expect(() => diffChange({ action: "delete", object: "deals", recordId: "302" }, deal)).toThrow(
      /given deals\/301 for a change to deals\/302/,
    );
  });
});

describe("diffChange with the policy engine", () => {
  const policy = parsePolicy(`
version: 1
crm: hubspot
objects:
  deals:
    update:
      allow: [closedate]
      approve: [amount]
`);

  it("checks rules only against fields that really change", () => {
    const change = {
      action: "update",
      object: "deals",
      recordId: "301",
      fields: { amount: 20000, closedate: "2027-01-01" },
    } as const;

    // Without the diff, the unchanged amount would wrongly need approval.
    expect(evaluateChange(policy, change).decision).toBe("approve");
    expect(evaluateChange(policy, diffChange(change, deal).change).decision).toBe("allow");
  });
});
