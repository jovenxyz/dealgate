import type { FieldValue } from "../change.js";
import { sameValue } from "../diff.js";
import { type Connector, CrmError, type CrmRecord, type SearchQuery } from "./connector.js";

export interface MemoryConnectorOptions {
  /** The objects this CRM has. Defaults to contacts, companies and deals. */
  objects?: readonly string[];
  /** Records to start with. Their objects are added to `objects`. */
  records?: readonly CrmRecord[];
}

const defaultObjects = ["contacts", "companies", "deals"];

/**
 * A fake CRM that keeps records in memory, for tests and demos.
 *
 * Like HubSpot, it stores numbers and true/false values as text, so `amount: 50000` comes
 * back as `"50000"`. Records are copied in and out, so changing a returned record doesn't
 * change what's stored.
 */
export class MemoryConnector implements Connector {
  readonly crm = "memory";
  readonly #objects = new Map<string, Map<string, CrmRecord>>();
  #nextId = 1000;

  constructor(options: MemoryConnectorOptions = {}) {
    for (const object of options.objects ?? defaultObjects) {
      this.#objects.set(object, new Map());
    }
    for (const record of options.records ?? []) {
      let records = this.#objects.get(record.object);
      if (records === undefined) {
        records = new Map();
        this.#objects.set(record.object, records);
      }
      if (records.has(record.id)) {
        throw new Error(`Duplicate record ${record.object}/${record.id}`);
      }
      records.set(record.id, { ...record, fields: toStored(record.fields) });

      const numericId = Number(record.id);
      if (Number.isSafeInteger(numericId) && numericId >= this.#nextId) {
        this.#nextId = numericId + 1;
      }
    }
  }

  async get(
    object: string,
    id: string,
    fields?: readonly string[],
  ): Promise<CrmRecord | undefined> {
    const record = this.#records(object).get(id);
    if (record === undefined) return undefined;
    if (fields === undefined) return copy(record);

    // Object.fromEntries (not assignment) so a field named "__proto__" stays an ordinary field.
    const picked = Object.fromEntries(
      fields.map((field) => [
        field,
        Object.hasOwn(record.fields, field) ? (record.fields[field] ?? null) : null,
      ]),
    );
    return { object, id, fields: picked };
  }

  async search(object: string, query: SearchQuery = {}): Promise<CrmRecord[]> {
    const where = Object.entries(query.where ?? {});
    const limit = query.limit ?? 100;
    const matches: CrmRecord[] = [];

    for (const record of this.#sorted(object)) {
      if (matches.length >= limit) break;
      const matched = where.every(([field, value]) =>
        sameValue(Object.hasOwn(record.fields, field) ? record.fields[field] : null, value),
      );
      if (matched) matches.push(copy(record));
    }
    return matches;
  }

  async create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    const records = this.#records(object);
    const id = String(this.#nextId++);
    const record: CrmRecord = { object, id, fields: toStored(fields) };
    records.set(id, record);
    return copy(record);
  }

  async update(object: string, id: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    const record = this.#existing(object, id);
    const updated: CrmRecord = { object, id, fields: { ...record.fields, ...toStored(fields) } };
    this.#records(object).set(id, updated);
    return copy(updated);
  }

  async delete(object: string, id: string): Promise<void> {
    this.#existing(object, id);
    this.#records(object).delete(id);
  }

  #records(object: string): Map<string, CrmRecord> {
    const records = this.#objects.get(object);
    if (records === undefined) {
      const known = [...this.#objects.keys()].join(", ");
      throw new CrmError("unknown_object", `This CRM has no object "${object}" (it has ${known}).`);
    }
    return records;
  }

  #existing(object: string, id: string): CrmRecord {
    const record = this.#records(object).get(id);
    if (record === undefined) {
      throw new CrmError("not_found", `There is no ${object} record with ID ${id}.`);
    }
    return record;
  }

  /** Records in ID order: numeric IDs by number, then any others alphabetically. */
  #sorted(object: string): CrmRecord[] {
    return [...this.#records(object).values()].sort((a, b) =>
      a.id.localeCompare(b.id, "en", { numeric: true }),
    );
  }
}

/** Stores values the way HubSpot does: numbers and true/false become text. */
function toStored(fields: Record<string, FieldValue>): Record<string, FieldValue> {
  return Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [
      field,
      typeof value === "number" || typeof value === "boolean" ? String(value) : value,
    ]),
  );
}

function copy(record: CrmRecord): CrmRecord {
  return { object: record.object, id: record.id, fields: { ...record.fields } };
}
