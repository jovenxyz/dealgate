import { describe, expect, it } from "vitest";
import type { CrmRecord } from "../../src/crm/index.js";
import { hiddenFields, hideFields, isHiddenField, parsePolicy } from "../../src/policy/index.js";

const policy = parsePolicy(`
version: 1
crm: hubspot
objects:
  contacts:
    hidden: [email, Date_Of_Birth]
  deals:
    update: allow
`);

describe("hiddenFields", () => {
  it("lists an object's hidden fields as the rules file writes them", () => {
    expect(hiddenFields(policy, "contacts")).toEqual(["email", "Date_Of_Birth"]);
    expect(hiddenFields(policy, "deals")).toEqual([]);
    expect(hiddenFields(policy, "companies")).toEqual([]);
    expect(hiddenFields(policy, "constructor")).toEqual([]);
  });
});

describe("isHiddenField", () => {
  it("matches field names ignoring case", () => {
    expect(isHiddenField(policy, "contacts", "email")).toBe(true);
    expect(isHiddenField(policy, "contacts", "EMAIL")).toBe(true);
    expect(isHiddenField(policy, "contacts", "date_of_birth")).toBe(true);
    expect(isHiddenField(policy, "contacts", "phone")).toBe(false);
  });

  it("only hides fields of the object that lists them", () => {
    expect(isHiddenField(policy, "deals", "email")).toBe(false);
    expect(isHiddenField(policy, "__proto__", "email")).toBe(false);
  });
});

describe("hideFields", () => {
  it("returns a copy of the record without its hidden fields", () => {
    const record: CrmRecord = {
      object: "contacts",
      id: "101",
      fields: {
        firstname: "Maya",
        Email: "maya.chen@acme.example",
        date_of_birth: "1990-01-01",
        phone: null,
      },
    };

    expect(hideFields(policy, record)).toEqual({
      object: "contacts",
      id: "101",
      fields: { firstname: "Maya", phone: null },
    });
    expect(record.fields.Email).toBe("maya.chen@acme.example");
  });

  it("leaves other objects' records alone", () => {
    const record: CrmRecord = { object: "deals", id: "301", fields: { email: "x" } };
    expect(hideFields(policy, record)).toEqual(record);
  });

  it("keeps a field named __proto__ as plain data", () => {
    const fields = JSON.parse('{"__proto__": "x", "email": "y"}');
    const shown = hideFields(policy, { object: "contacts", id: "1", fields });

    expect(Object.hasOwn(shown.fields, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(shown.fields)).toBe(Object.prototype);
    expect(Object.keys(shown.fields)).toEqual(["__proto__"]);
  });
});
