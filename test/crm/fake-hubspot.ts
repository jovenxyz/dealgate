// A small stand-in for HubSpot's CRM API (v3), for tests. It answers the requests
// HubSpotConnector makes, the way HubSpot documents them: values as text, 404s for missing
// records, 400s for unknown object types and read-only properties, and search filters.

export const fakeToken = "test-token-not-real";

interface Property {
  name: string;
  calculated?: boolean;
  modificationMetadata?: { readOnlyValue: boolean };
}

export interface Call {
  method: string;
  path: string;
  body: unknown;
  authorization: string | null;
}

/** A scripted answer for the next request, instead of the normal one. */
export type Scripted = Response | "network-error" | "hang";

const readOnly = { modificationMetadata: { readOnlyValue: true } };

const schemas: Record<string, Property[]> = {
  contacts: [
    { name: "firstname" },
    { name: "lastname" },
    { name: "email" },
    { name: "jobtitle" },
    { name: "hs_object_id", ...readOnly },
    { name: "createdate", ...readOnly },
    { name: "hs_email_domain", calculated: true },
  ],
  deals: [
    { name: "dealname" },
    { name: "amount" },
    { name: "dealstage" },
    { name: "closedate" },
    { name: "hs_object_id", ...readOnly },
    { name: "createdate", ...readOnly },
  ],
};

export function fakeHubSpot() {
  const records = new Map<string, Map<string, Record<string, string | null>>>([
    [
      "contacts",
      new Map([
        [
          "101",
          {
            firstname: "Maya",
            lastname: "Chen",
            email: "maya.chen@acme.example",
            jobtitle: "VP Operations",
            hs_object_id: "101",
            createdate: "2026-01-05T10:00:00.000Z",
            hs_email_domain: "acme.example",
          },
        ],
      ]),
    ],
    [
      "deals",
      new Map([
        [
          "301",
          {
            dealname: "Acme Corp — renewal",
            amount: "20000",
            dealstage: "contractsent",
            closedate: null,
            hs_object_id: "301",
            createdate: "2026-02-01T10:00:00.000Z",
          },
        ],
        [
          "302",
          {
            dealname: "Bluepeak — pilot",
            amount: "8500",
            dealstage: "presentationscheduled",
            closedate: null,
            hs_object_id: "302",
            createdate: "2026-02-02T10:00:00.000Z",
          },
        ],
      ]),
    ],
  ]);
  const calls: Call[] = [];
  const scripted: Scripted[] = [];
  let nextId = 5000;

  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const authorization = new Headers(init?.headers).get("authorization");
    calls.push({ method, path: url.pathname + url.search, body, authorization });

    const next = scripted.shift();
    if (next === "network-error") throw new TypeError("fetch failed");
    if (next === "hang") {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }
    if (next !== undefined) return next;

    if (authorization !== `Bearer ${fakeToken}`) {
      return json(401, { status: "error", message: "Authentication credentials not found." });
    }
    return route(method, url, body);
  };

  function route(method: string, url: URL, raw: unknown): Response {
    const body = (raw ?? {}) as RequestBody;
    const parts = url.pathname.split("/").filter(Boolean); // crm, v3, objects|properties, ...
    const [, , kind, object, id, extra] = parts;
    const table = object === undefined ? undefined : records.get(object);
    const schema = object === undefined ? undefined : schemas[object];
    if (table === undefined || schema === undefined) {
      return json(400, {
        status: "error",
        message: `Unable to infer object type from: ${object}`,
        category: "VALIDATION_ERROR",
        correlationId: "corr-unknown-object",
      });
    }

    if (kind === "properties" && method === "GET") return json(200, { results: schema });

    if (method === "POST" && id === "batch" && extra === "read") {
      const wanted = body.properties as string[];
      const results = (body.inputs ?? []).flatMap(({ id: recordId }) => {
        const found = table.get(recordId);
        return found === undefined ? [] : [{ id: recordId, properties: only(found, wanted) }];
      });
      return results.length > 0
        ? json(200, { status: "COMPLETE", results })
        : json(207, {
            status: "COMPLETE",
            results: [],
            errors: [{ category: "OBJECT_NOT_FOUND" }],
          });
    }

    if (method === "POST" && id === "search") {
      const filters: { propertyName: string; operator: string; value?: string }[] =
        body.filterGroups?.[0]?.filters ?? [];
      const results = [...table.entries()]
        .filter(([, props]) =>
          filters.every((f) =>
            f.operator === "NOT_HAS_PROPERTY"
              ? !props[f.propertyName]
              : props[f.propertyName] === f.value,
          ),
        )
        .sort(([a], [b]) => Number(a) - Number(b))
        .slice(0, body.limit ?? 10)
        .map(([recordId, props]) => ({ id: recordId, properties: { ...props } }));
      return json(200, { total: results.length, results });
    }

    if (method === "POST" && id === undefined) {
      const rejected = writeProblem(schema, body.properties as Record<string, string>);
      if (rejected !== undefined) return rejected;
      const recordId = String(nextId++);
      const props = {
        ...stored(body.properties as Record<string, string>),
        hs_object_id: recordId,
        createdate: "now",
      };
      table.set(recordId, props);
      return json(201, { id: recordId, properties: props });
    }

    const found = id === undefined ? undefined : table.get(id);
    if (found === undefined || id === undefined) {
      return json(404, {
        status: "error",
        message: "resource not found",
        category: "OBJECT_NOT_FOUND",
        correlationId: "corr-not-found",
      });
    }

    if (method === "GET") {
      const wanted = url.searchParams.get("properties")?.split(",") ?? ["firstname", "dealname"];
      return json(200, { id, properties: only(found, [...wanted, "hs_object_id"]) });
    }
    if (method === "PATCH") {
      const rejected = writeProblem(schema, body.properties as Record<string, string>);
      if (rejected !== undefined) return rejected;
      Object.assign(found, stored(body.properties as Record<string, string>));
      return json(200, { id, properties: { ...found } });
    }
    if (method === "DELETE") {
      table.delete(id);
      return new Response(null, { status: 204 });
    }
    return json(405, { status: "error", message: "Method not allowed" });
  }

  return {
    fetch: fetch as typeof globalThis.fetch,
    records,
    calls,
    /** Answer the next requests with these instead of normally, in order. */
    script: (...responses: Scripted[]) => {
      scripted.push(...responses);
    },
  };
}

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function only(props: Record<string, string | null>, wanted: readonly string[]) {
  return Object.fromEntries(
    wanted.filter((name) => name in props).map((name) => [name, props[name] ?? null]),
  );
}

/** HubSpot stores an empty string as "no value". */
function stored(properties: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => [name, value === "" ? null : value]),
  );
}

function writeProblem(schema: Property[], properties: Record<string, string>) {
  for (const name of Object.keys(properties)) {
    const property = schema.find((p) => p.name === name);
    if (
      property === undefined ||
      property.modificationMetadata?.readOnlyValue ||
      property.calculated
    ) {
      return json(400, {
        status: "error",
        message: `Property values were not valid: ${name} can't be set`,
        category: "VALIDATION_ERROR",
        correlationId: "corr-invalid",
      });
    }
  }
  return undefined;
}

interface RequestBody {
  /** Property names for batch read; property values for create and update. */
  properties?: string[] | Record<string, string>;
  inputs?: { id: string }[];
  filterGroups?: { filters: { propertyName: string; operator: string; value?: string }[] }[];
  limit?: number;
}
