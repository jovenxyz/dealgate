import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Change } from "../../src/change.js";
import {
  databasePathFor,
  type NewRequest,
  Store,
  StoreError,
  type StoreOptions,
} from "../../src/store/index.js";
import { loadSqlite } from "../../src/store/sqlite.js";

let dir: string;
let opened: Store[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dealgate-store-"));
  opened = [];
});

afterEach(() => {
  for (const store of opened) {
    try {
      store.close();
    } catch {
      // Already closed by the test.
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

/** A clock that moves forward one second on every reading. */
function clock(): StoreOptions {
  let time = Date.parse("2026-12-01T09:00:00.000Z");
  return {
    now: () => {
      time += 1000;
      return new Date(time);
    },
  };
}

/**
 * Opens a store with a fixed clock. Without a path it's in memory, which is much faster.
 * Tests about files (reopening, sharing, the audit log triggers) pass a path.
 */
function openStore(path?: string): Store {
  const store = path === undefined ? Store.inMemory(clock()) : Store.open(path, clock());
  opened.push(store);
  return store;
}

const updateDeal: Change = {
  action: "update",
  object: "deals",
  recordId: "301",
  fields: { dealstage: "closedwon", amount: "50000" },
};

const createContact: Change = {
  action: "create",
  object: "contacts",
  fields: { firstname: "Ada" },
};

function request(overrides: Partial<NewRequest> = {}): NewRequest {
  return {
    agent: "sales-assistant",
    decision: "approve",
    reasons: [],
    changes: [
      {
        change: updateDeal,
        diff: [
          { field: "dealstage", before: "contractsent", after: "closedwon" },
          { field: "amount", before: "20000", after: "50000" },
        ],
        decision: "approve",
        reasons: [
          {
            decision: "approve",
            field: "dealstage",
            message: "Changing deals.dealstage needs approval.",
          },
        ],
        status: "pending",
      },
      {
        change: createContact,
        diff: [{ field: "firstname", before: null, after: "Ada" }],
        decision: "allow",
        reasons: [{ decision: "allow", message: "Creating contacts is allowed." }],
        status: "applied",
      },
    ],
    ...overrides,
  };
}

describe("opening", () => {
  it("creates the .dealgate folder with its own .gitignore", () => {
    const store = Store.openInProject(dir);
    opened.push(store);

    expect(existsSync(databasePathFor(dir))).toBe(true);
    expect(readFileSync(join(dir, ".dealgate", ".gitignore"), "utf8")).toMatch(/^\*$/m);
  });

  it("keeps data between openings", () => {
    const path = join(dir, "nested", "folder", "test.db");
    const first = openStore(path);
    first.addRequest(request({ id: "r1" }));
    first.close();

    const second = openStore(path);
    expect(second.getRequest("r1")?.changes).toHaveLength(2);
  });

  it("lets two connections share one file", () => {
    const path = join(dir, "shared.db");
    const server = openStore(path);
    const cli = openStore(path);

    server.addRequest(request({ id: "r1" }));
    expect(cli.listChanges({ status: "pending" }).map((c) => c.id)).toEqual([1]);
    expect(cli.setStatus(1, { from: "pending", to: "applied", decidedBy: "maya" })).toBe(true);
    expect(server.getChange(1)?.status).toBe("applied");
  });

  it("refuses a database from a newer version of dealgate", () => {
    const path = join(dir, "future.db");
    const { DatabaseSync } = loadSqlite();
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 99");
    raw.close();

    expect(() => openStore(path)).toThrow(StoreError);
    expect(() => openStore(path)).toThrow(/created by a newer version of dealgate \(schema 99/);
  });
});

describe("requests and changes", () => {
  it("saves a request and its changes, numbering changes from 1", () => {
    const store = openStore();
    const saved = store.addRequest(request({ id: "r1" }));

    expect(saved).toMatchObject({
      id: "r1",
      agent: "sales-assistant",
      decision: "approve",
      reasons: [],
      createdAt: "2026-12-01T09:00:01.000Z",
    });
    expect(saved.changes.map((c) => [c.id, c.position, c.status, c.recordId])).toEqual([
      [1, 0, "pending", "301"],
      [2, 1, "applied", null],
    ]);
    expect(saved.changes[0]?.change).toEqual(updateDeal);
    expect(saved.changes[1]?.change).toEqual(createContact);
    expect(saved.changes[0]?.diff).toEqual(request().changes[0]?.diff);
    expect(saved.changes[0]?.reasons).toEqual(request().changes[0]?.reasons);

    expect(store.addRequest(request()).changes.map((c) => c.id)).toEqual([3, 4]);
  });

  it("stores deletes without fields", () => {
    const store = openStore();
    const deleteDeal: Change = { action: "delete", object: "deals", recordId: "304" };
    const saved = store.addRequest({
      agent: "a",
      decision: "deny",
      reasons: [],
      changes: [{ change: deleteDeal, diff: [], decision: "deny", reasons: [], status: "denied" }],
    });
    expect(saved.changes[0]?.change).toEqual(deleteDeal);
  });

  it("makes up a request ID when the agent doesn't send one", () => {
    expect(openStore().addRequest(request()).id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("refuses a request ID that's already used, and saves nothing from the repeat", () => {
    const store = openStore();
    store.addRequest(request({ id: "r1" }));

    expect(() => store.addRequest(request({ id: "r1" }))).toThrow(
      expect.objectContaining({ code: "duplicate_request" }),
    );
    expect(store.listChanges()).toHaveLength(2);
  });

  it("keeps field names like __proto__ as ordinary fields", () => {
    const store = openStore();
    const fields = JSON.parse('{"__proto__": "x", "firstname": "Ada"}');
    const saved = store.addRequest({
      agent: "a",
      decision: "allow",
      reasons: [],
      changes: [
        {
          change: { action: "create", object: "contacts", fields },
          diff: [],
          decision: "allow",
          reasons: [],
          status: "pending",
        },
      ],
    });
    const change = saved.changes[0]?.change;
    expect(change?.action === "create" && Object.keys(change.fields)).toEqual([
      "__proto__",
      "firstname",
    ]);
  });

  it("lists changes by status and request, oldest first, up to a limit", () => {
    const store = openStore();
    store.addRequest(request({ id: "r1" }));
    store.addRequest(request({ id: "r2" }));

    expect(store.listChanges({ status: "pending" }).map((c) => c.id)).toEqual([1, 3]);
    expect(
      store.listChanges({ status: ["pending", "applied"], limit: 3 }).map((c) => c.id),
    ).toEqual([1, 2, 3]);
    expect(store.listChanges({ requestId: "r2" }).map((c) => c.id)).toEqual([3, 4]);
    expect(store.listChanges({ requestId: "r2", status: "applied" }).map((c) => c.id)).toEqual([4]);
  });

  it("returns undefined for IDs it doesn't have", () => {
    const store = openStore();
    expect(store.getChange(99)).toBeUndefined();
    expect(store.getRequest("nope")).toBeUndefined();
  });
});

describe("status changes", () => {
  it("only moves a change from the expected status", () => {
    const store = openStore();
    store.addRequest(request());

    expect(store.setStatus(1, { from: "pending", to: "applied", decidedBy: "maya" })).toBe(true);
    // A second approval, say from another person at the same moment, finds it already applied.
    expect(store.setStatus(1, { from: "pending", to: "rejected", decidedBy: "liam" })).toBe(false);

    const change = store.getChange(1);
    expect(change).toMatchObject({ status: "applied", decidedBy: "maya" });
    expect(change && change.updatedAt > change.createdAt).toBe(true);
  });

  it("accepts several starting statuses", () => {
    const store = openStore();
    store.addRequest(request());
    expect(store.setStatus(2, { from: ["pending", "applied"], to: "undone" })).toBe(true);
  });

  it("records the new record's ID when a create is applied", () => {
    const store = openStore();
    store.addRequest(request());
    store.setStatus(2, { from: "applied", to: "applied", recordId: "1000" });
    expect(store.getChange(2)?.recordId).toBe("1000");
  });

  it("records why a change failed", () => {
    const store = openStore();
    store.addRequest(request());
    store.setStatus(1, { from: "pending", to: "failed", error: "HubSpot returned 502" });
    expect(store.getChange(1)).toMatchObject({ status: "failed", error: "HubSpot returned 502" });
  });

  it("returns false for a change that doesn't exist", () => {
    expect(openStore().setStatus(99, { from: "pending", to: "applied" })).toBe(false);
  });
});

describe("saved copies", () => {
  const before = {
    object: "deals",
    id: "301",
    fields: { dealname: "Acme Corp — renewal", amount: "20000", description: null },
  };

  it("saves and returns the record as it was", () => {
    const store = openStore();
    store.addRequest(request());
    const saved = store.saveSnapshot(1, before);

    expect(saved).toEqual({ changeId: 1, record: before, takenAt: "2026-12-01T09:00:02.000Z" });
    expect(store.getSnapshot(1)).toEqual(saved);
  });

  it("keeps one copy per change", () => {
    const store = openStore();
    store.addRequest(request());
    store.saveSnapshot(1, before);
    expect(() => store.saveSnapshot(1, { ...before, fields: {} })).toThrow(
      expect.objectContaining({ code: "snapshot_exists" }),
    );
    expect(store.getSnapshot(1)?.record).toEqual(before);
  });

  it("returns undefined when a change has no copy", () => {
    expect(openStore().getSnapshot(1)).toBeUndefined();
  });
});

describe("audit log", () => {
  it("adds entries and lists them oldest first", () => {
    const store = openStore();
    store.addRequest(request({ id: "r1" }));

    const first = store.appendAudit({
      event: "proposed",
      actor: "sales-assistant",
      requestId: "r1",
      changeId: 1,
      details: { decision: "approve" },
    });
    store.appendAudit({ event: "approved", actor: "maya", requestId: "r1", changeId: 1 });
    store.appendAudit({ event: "applied", actor: "maya", requestId: "r1", changeId: 2 });

    expect(first).toEqual({
      id: 1,
      at: "2026-12-01T09:00:02.000Z",
      event: "proposed",
      actor: "sales-assistant",
      requestId: "r1",
      changeId: 1,
      details: { decision: "approve" },
    });
    expect(store.listAudit().map((e) => e.event)).toEqual(["proposed", "approved", "applied"]);
    expect(store.listAudit({ changeId: 1 }).map((e) => e.id)).toEqual([1, 2]);
    expect(store.listAudit({ afterId: 1, limit: 1 }).map((e) => e.id)).toEqual([2]);
    expect(store.listAudit({ requestId: "r1" })).toHaveLength(3);
    expect(store.listAudit({ changeId: 2 })[0]?.details).toEqual({});
  });

  it("can't be changed or deleted, even with SQL", () => {
    const path = join(dir, "audit.db");
    const store = openStore(path);
    store.appendAudit({ event: "proposed", actor: "sales-assistant" });

    const { DatabaseSync } = loadSqlite();
    const raw = new DatabaseSync(path);
    try {
      expect(() => raw.exec("UPDATE audit_log SET actor = 'someone else'")).toThrow(
        /audit log entries cannot be changed/,
      );
      expect(() => raw.exec("DELETE FROM audit_log")).toThrow(
        /audit log entries cannot be deleted/,
      );
    } finally {
      raw.close();
    }
    expect(store.listAudit()[0]?.actor).toBe("sales-assistant");
  });
});

describe("transactions", () => {
  it("saves nothing if anything inside fails", () => {
    const store = openStore();
    expect(() =>
      store.transaction(() => {
        store.addRequest(request({ id: "r1" }));
        store.appendAudit({ event: "proposed", actor: "a", requestId: "r1" });
        throw new Error("boom");
      }),
    ).toThrow("boom");

    expect(store.getRequest("r1")).toBeUndefined();
    expect(store.listAudit()).toEqual([]);
  });

  it("refuses async callbacks and saves nothing", () => {
    const store = openStore();
    expect(() =>
      store.transaction(async () => {
        store.appendAudit({ event: "proposed", actor: "a" });
      }),
    ).toThrow(/must not be async/);
    expect(store.listAudit()).toEqual([]);
  });
});
