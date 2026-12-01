import type { FieldValue } from "../change.js";
import { type Connector, CrmError, type CrmRecord, type SearchQuery } from "./connector.js";

export interface HubSpotConnectorOptions {
  /** A HubSpot access token: a service key, or a private or static-auth app's token. */
  token: string;
  /** Defaults to HubSpot's API. */
  baseUrl?: string;
  /** Defaults to Node's `fetch`. Tests pass a fake HubSpot. */
  fetch?: typeof fetch;
  /** Waits between retries. Tests pass one that doesn't wait. */
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for each HubSpot response. Defaults to 30 seconds. */
  timeoutMs?: number;
}

/** Tries per request, including the first. */
const maxTries = 3;
/** Longest "try again in" wait we'll sit through; anything longer fails straight away. */
const maxRetryWaitMs = 10_000;
/**
 * HubSpot object types (`contacts`, `p_projects`, `2-123456`), record IDs and property names
 * only use these characters. Checking keeps agent input from reshaping the request URL.
 */
const safeName = /^[A-Za-z0-9_-]+$/;

interface HubSpotObject {
  id: string;
  properties: Record<string, string | null>;
}

interface RequestOptions {
  /**
   * Reads are retried after server errors and network problems. Writes aren't, because a
   * create that failed partway may still have happened; retrying could make a duplicate.
   */
  read: boolean;
  /** What the request is about, for "not found" messages. */
  record?: { object: string; id: string };
}

/**
 * Talks to HubSpot's CRM API (v3) with an access token.
 *
 * Values come back from HubSpot as text, the same way the fakes store them. Deleting a record
 * archives it in HubSpot. All requests send the token in the Authorization header; it never
 * appears in messages.
 */
export class HubSpotConnector implements Connector {
  readonly crm = "hubspot";
  readonly #token: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #timeoutMs: number;
  /** Writable property names per object, fetched once. */
  readonly #writable = new Map<string, Promise<string[]>>();

  constructor(options: HubSpotConnectorOptions) {
    if (options.token.trim() === "") {
      throw new CrmError("unauthorized", "The HubSpot access token is empty.");
    }
    this.#token = options.token.trim();
    this.#baseUrl = (options.baseUrl ?? "https://api.hubapi.com").replace(/\/+$/, "");
    this.#fetch = options.fetch ?? fetch;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  async get(
    object: string,
    id: string,
    fields?: readonly string[],
  ): Promise<CrmRecord | undefined> {
    checkObject(object);
    // HubSpot IDs are numbers; anything else can't be a record.
    if (!safeName.test(id)) return undefined;

    if (fields !== undefined) {
      const asked = fields.filter((field) => safeName.test(field));
      const query = asked.length > 0 ? `?properties=${asked.join(",")}` : "";
      const found = (await this.#request(
        "GET",
        `/crm/v3/objects/${object}/${id}${query}`,
        undefined,
        {
          read: true,
          record: { object, id },
        },
      )) as HubSpotObject | undefined;
      return found === undefined
        ? undefined
        : { object, id: found.id, fields: pick(found, fields) };
    }

    // The whole record: every property that can be written, so it can be re-created later.
    // Batch read takes the property list in the body, which can be too long for a URL.
    const properties = await this.#writableProperties(object);
    const response = (await this.#request(
      "POST",
      `/crm/v3/objects/${object}/batch/read`,
      { inputs: [{ id }], properties },
      { read: true, record: { object, id } },
    )) as { results?: HubSpotObject[] } | undefined;
    const found = response?.results?.find((result) => result.id === id);
    return found === undefined ? undefined : { object, id, fields: pick(found, properties) };
  }

  async search(object: string, query: SearchQuery = {}): Promise<CrmRecord[]> {
    checkObject(object);
    const limit = Math.min(query.limit ?? 100, 100);
    if (limit <= 0) return [];

    const filters = Object.entries(query.where ?? {}).map(([field, value]) =>
      value === null || value === ""
        ? { propertyName: field, operator: "NOT_HAS_PROPERTY" }
        : { propertyName: field, operator: "EQ", value: String(value) },
    );
    const response = (await this.#request(
      "POST",
      `/crm/v3/objects/${object}/search`,
      {
        filterGroups: filters.length > 0 ? [{ filters }] : [],
        sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }],
        limit,
      },
      { read: true },
    )) as { results?: HubSpotObject[] };
    return (response.results ?? []).map((found) => ({
      object,
      id: found.id,
      fields: { ...found.properties },
    }));
  }

  async create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    checkObject(object);
    const created = (await this.#request(
      "POST",
      `/crm/v3/objects/${object}`,
      { properties: toHubSpot(fields) },
      { read: false },
    )) as HubSpotObject;
    return { object, id: created.id, fields: { ...created.properties } };
  }

  async update(object: string, id: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    checkObject(object);
    if (!safeName.test(id)) throw notFound(object, id);
    const updated = (await this.#request(
      "PATCH",
      `/crm/v3/objects/${object}/${id}`,
      { properties: toHubSpot(fields) },
      { read: false, record: { object, id } },
    )) as HubSpotObject | undefined;
    if (updated === undefined) throw notFound(object, id);
    return { object, id, fields: { ...updated.properties } };
  }

  async delete(object: string, id: string): Promise<void> {
    checkObject(object);
    if (!safeName.test(id)) throw notFound(object, id);
    const found = await this.#request("DELETE", `/crm/v3/objects/${object}/${id}`, undefined, {
      read: false,
      record: { object, id },
    });
    if (found === undefined) throw notFound(object, id);
  }

  /** Names of the properties of `object` that can be written, sorted. Cached per object. */
  #writableProperties(object: string): Promise<string[]> {
    let names = this.#writable.get(object);
    if (names === undefined) {
      names = this.#request("GET", `/crm/v3/properties/${object}`, undefined, { read: true }).then(
        (response) =>
          ((response as { results?: HubSpotProperty[] } | undefined)?.results ?? [])
            .filter((p) => p.modificationMetadata?.readOnlyValue !== true && p.calculated !== true)
            .map((p) => p.name)
            .sort(),
      );
      // Don't keep a failure around; the next call should ask again.
      names.catch(() => this.#writable.delete(object));
      this.#writable.set(object, names);
    }
    return names;
  }

  /**
   * Sends one request, retrying as `options.read` allows. Returns the parsed JSON body; `{}`
   * for a success with no body; or undefined when HubSpot says the record isn't there.
   */
  async #request(
    method: string,
    path: string,
    body: unknown,
    options: RequestOptions,
  ): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      try {
        response = await this.#fetch(`${this.#baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${this.#token}`,
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
      } catch (error) {
        if (options.read && attempt < maxTries) {
          await this.#sleep(backoff(attempt));
          continue;
        }
        const reason =
          error instanceof Error && error.name === "TimeoutError"
            ? "didn't answer in time"
            : "couldn't be reached";
        throw unavailable(`HubSpot ${reason}`, options.read);
      }

      if (response.status === 429 && attempt < maxTries) {
        const wait = retryAfterMs(response) ?? backoff(attempt);
        if (wait <= maxRetryWaitMs) {
          await this.#sleep(wait);
          continue;
        }
      }
      if (response.status >= 500 && options.read && attempt < maxTries) {
        await this.#sleep(backoff(attempt));
        continue;
      }

      if (response.ok) {
        const text = await response.text();
        if (text === "") return {};
        try {
          return JSON.parse(text);
        } catch {
          throw unavailable("HubSpot sent a response dealgate couldn't read", options.read);
        }
      }
      if (response.status === 404 && options.record !== undefined) {
        const problem = await readProblem(response);
        if (!looksLikeUnknownObject(problem.message)) return undefined;
        throw new CrmError("unknown_object", `HubSpot has no object "${options.record.object}".`);
      }
      throw await toCrmError(response, options.read);
    }
  }
}

interface HubSpotProperty {
  name: string;
  calculated?: boolean;
  modificationMetadata?: { readOnlyValue?: boolean };
}

interface Problem {
  message: string | undefined;
  reference: string | undefined;
}

async function readProblem(response: Response): Promise<Problem> {
  try {
    const body = (await response.json()) as { message?: unknown; correlationId?: unknown };
    return {
      message: typeof body.message === "string" ? body.message : undefined,
      reference: typeof body.correlationId === "string" ? body.correlationId : undefined,
    };
  } catch {
    return { message: undefined, reference: undefined };
  }
}

function looksLikeUnknownObject(message: string | undefined): boolean {
  return message !== undefined && /object type/i.test(message);
}

async function toCrmError(response: Response, read: boolean): Promise<CrmError> {
  const { message, reference } = await readProblem(response);
  const says = message === undefined ? "" : ` HubSpot says: ${message}`;
  const ref = reference === undefined ? "" : ` (HubSpot reference ${reference})`;

  switch (response.status) {
    case 400:
    case 404:
      return looksLikeUnknownObject(message)
        ? new CrmError("unknown_object", `HubSpot doesn't know that object.${says}${ref}`)
        : new CrmError("rejected", `HubSpot refused the request.${says}${ref}`);
    case 401:
      return new CrmError(
        "unauthorized",
        `HubSpot didn't accept the access token. Check that HUBSPOT_TOKEN holds a current token; keys can expire or be rotated.${ref}`,
      );
    case 403:
      return new CrmError(
        "forbidden",
        `The HubSpot token isn't allowed to do this. Give it the scope HubSpot names.${says}${ref}`,
      );
    case 429:
      return new CrmError(
        "rate_limited",
        `HubSpot is limiting requests right now. Try again in a minute.${ref}`,
      );
    default:
      return response.status >= 500
        ? unavailable(`HubSpot had a problem (status ${response.status})${ref}`, read)
        : new CrmError(
            "rejected",
            `HubSpot refused the request (status ${response.status}).${says}${ref}`,
          );
  }
}

function unavailable(what: string, read: boolean): CrmError {
  return new CrmError(
    "unavailable",
    read
      ? `${what}. Try again shortly.`
      : `${what}, so dealgate can't tell whether the change was made. Check HubSpot before trying again.`,
  );
}

function notFound(object: string, id: string): CrmError {
  return new CrmError("not_found", `There is no ${object} record with ID ${id}.`);
}

function checkObject(object: string): void {
  if (!safeName.test(object)) {
    throw new CrmError("unknown_object", `HubSpot has no object "${object}".`);
  }
}

/** Only the asked-for fields, with null for any the record doesn't have. */
function pick(found: HubSpotObject, fields: readonly string[]): Record<string, FieldValue> {
  const properties = found.properties ?? {};
  return Object.fromEntries(
    fields.map((field) => [
      field,
      Object.hasOwn(properties, field) ? (properties[field] ?? null) : null,
    ]),
  );
}

/** HubSpot takes text; an empty string clears a property. */
function toHubSpot(fields: Record<string, FieldValue>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [field, value === null ? "" : String(value)]),
  );
}

function backoff(attempt: number): number {
  return 1000 * 2 ** (attempt - 1);
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}
