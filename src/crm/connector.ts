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
   * fields are returned, and any the record doesn't have are `null`. Without `fields`, every
   * field that can be written is returned, so the record can be re-created from it. (A real CRM
   * also has fields it calculates itself; those are left out.)
   */
  get(object: string, id: string, fields?: readonly string[]): Promise<CrmRecord | undefined>;

  /**
   * Finds records matching the query, in a stable order. Which fields come back depends on the
   * CRM; use `get` for specific fields.
   */
  search(object: string, query?: SearchQuery): Promise<CrmRecord[]>;

  /** Creates a record and returns it, with its new ID. */
  create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord>;

  /** Changes some fields of a record and returns the record as the CRM reports it. */
  update(object: string, id: string, fields: Record<string, FieldValue>): Promise<CrmRecord>;

  /** Deletes a record. */
  delete(object: string, id: string): Promise<void>;
}

export type CrmErrorCode =
  /** The record doesn't exist. */
  | "not_found"
  /** The CRM has no such object. */
  | "unknown_object"
  /** The CRM didn't accept the credentials. */
  | "unauthorized"
  /** The credentials work but aren't allowed to do this. */
  | "forbidden"
  /** The CRM refused the values, for example a field that doesn't exist or can't be written. */
  | "rejected"
  /** The CRM kept saying "too many requests". */
  | "rate_limited"
  /** The CRM couldn't be reached or had a problem of its own. */
  | "unavailable";

/** A CRM refused a request in a way dealgate can explain to the agent. */
export class CrmError extends Error {
  override readonly name = "CrmError";
  readonly code: CrmErrorCode;

  constructor(code: CrmErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
