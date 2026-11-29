import type { Change, FieldValue } from "./change.js";
import { CrmError, type CrmRecord } from "./crm/connector.js";

/** One field's value now and the value the change would give it. */
export interface FieldChange {
  field: string;
  before: FieldValue;
  after: FieldValue;
}

export interface Diff {
  /**
   * The change with every field that wouldn't actually change removed. This is what the
   * rules should be checked against and what should be written to the CRM.
   */
  change: Change;
  /** Before/after for each field that would change, in the order the change listed them. */
  fields: FieldChange[];
}

/**
 * True when two values mean the same thing to the CRM. Values are compared as text, so
 * `50000` and `"50000"` match, and empty text matches `null`. Text comparison (not numeric)
 * keeps values like zip codes and phone numbers exact: `"0123"` doesn't match `"123"`.
 */
export function sameValue(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  return asText(a) === asText(b);
}

/**
 * Compares a change with the record as it is now. `current` is the record the change
 * targets; it's ignored for creates and required for updates and deletes.
 */
export function diffChange(change: Change, current: CrmRecord | undefined): Diff {
  if (change.action === "create") {
    const kept = Object.entries(change.fields).filter(([, after]) => !sameValue(null, after));
    return {
      change: { ...change, fields: Object.fromEntries(kept) },
      fields: kept.map(([field, after]) => ({ field, before: null, after })),
    };
  }

  if (current === undefined) {
    throw new CrmError(
      "not_found",
      `There is no ${change.object} record with ID ${change.recordId}.`,
    );
  }
  if (current.object !== change.object || current.id !== change.recordId) {
    throw new Error(
      `diffChange was given ${current.object}/${current.id} for a change to ${change.object}/${change.recordId}.`,
    );
  }

  if (change.action === "delete") {
    return {
      change,
      fields: Object.entries(current.fields)
        .filter(([, before]) => !sameValue(before, null))
        .map(([field, before]) => ({ field, before, after: null })),
    };
  }

  const fields: FieldChange[] = [];
  for (const [field, after] of Object.entries(change.fields)) {
    const before = Object.hasOwn(current.fields, field) ? (current.fields[field] ?? null) : null;
    if (!sameValue(before, after)) fields.push({ field, before, after });
  }
  return {
    change: {
      ...change,
      fields: Object.fromEntries(fields.map(({ field, after }) => [field, after])),
    },
    fields,
  };
}

function asText(value: FieldValue | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}
