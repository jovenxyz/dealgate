import type { FieldValue } from "../change.js";

/** Converts values the way HubSpot stores them: numbers and true/false become text. */
export function toCrmValues(fields: Record<string, FieldValue>): Record<string, FieldValue> {
  return Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [
      field,
      typeof value === "number" || typeof value === "boolean" ? String(value) : value,
    ]),
  );
}

/** Orders record IDs: numeric IDs by number, then any others alphabetically. */
export function compareIds(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}
