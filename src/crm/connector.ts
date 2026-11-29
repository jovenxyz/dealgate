import type { FieldValue } from "../change.js";

/** One record in the CRM, such as a contact or a deal. */
export interface CrmRecord {
  /** The CRM object it belongs to, such as `deals`. */
  object: string;
  /** The CRM's ID for the record. */
  id: string;
  /** Field values. A field that has no value is `null`. */
  fields: Record<string, FieldValue>;
}

export interface SearchQuery {
  /** Only return records whose fields have exactly these values. */
  where?: Record<string, FieldValue>;
  /** The most records to return. Defaults to 100. */
  limit?: number;
}

/**
 * What dealgate needs from a CRM. Every CRM (HubSpot, and the in-memory fake used in tests
 * and demos) implements this, so the rest of dealgate doesn't depend on any one CRM.
 */
export interface Connector {
  /** Which CRM this is, such as `hubspot` or `memory`. */
  readonly crm: string;

  /**
   * Reads one record, or returns undefined if it doesn't exist. With `fields`, only those
   * fields are returned, and any the record doesn't have are `null`.
   */
  get(object: string, id: string, fields?: readonly string[]): Promise<CrmRecord | undefined>;

  /** Finds records matching the query, in a stable order. */
  search(object: string, query?: SearchQuery): Promise<CrmRecord[]>;

  /** Creates a record and returns it, with its new ID. */
  create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord>;

  /** Changes some fields of a record and returns the whole updated record. */
  update(object: string, id: string, fields: Record<string, FieldValue>): Promise<CrmRecord>;

  /** Deletes a record. */
  delete(object: string, id: string): Promise<void>;
}

export type CrmErrorCode = "not_found" | "unknown_object";

/** A CRM refused a request in a way dealgate can explain to the agent. */
export class CrmError extends Error {
  override readonly name = "CrmError";
  readonly code: CrmErrorCode;

  constructor(code: CrmErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
