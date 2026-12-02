import type { CrmRecord } from "../crm/connector.js";
import type { Policy } from "./schema.js";

// Hidden fields: fields the rules file lists under `objects.<name>.hidden`. Agents can't read
// or change them; people still can. Names match ignoring case, so an agent can't get around
// the list by asking for `SSN` instead of `ssn`.

/** The fields of `object` the rules file hides from agents, as written in the file. */
export function hiddenFields(policy: Policy, object: string): string[] {
  // Object.hasOwn keeps names like "constructor" from matching built-in object properties.
  const rules = Object.hasOwn(policy.objects, object) ? policy.objects[object] : undefined;
  return [...(rules?.hidden ?? [])];
}

/** True if the rules file hides `field` of `object` from agents. Names match ignoring case. */
export function isHiddenField(policy: Policy, object: string, field: string): boolean {
  const name = field.toLowerCase();
  return hiddenFields(policy, object).some((hidden) => hidden.toLowerCase() === name);
}

/** A copy of the record without the fields the rules file hides from agents. */
export function hideFields(policy: Policy, record: CrmRecord): CrmRecord {
  const hidden = new Set(hiddenFields(policy, record.object).map((field) => field.toLowerCase()));
  return {
    ...record,
    fields: Object.fromEntries(
      Object.entries(record.fields).filter(([field]) => !hidden.has(field.toLowerCase())),
    ),
  };
}
