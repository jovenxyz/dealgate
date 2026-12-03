import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Change, FieldValue } from "../change.js";
import type { CrmRecord } from "../crm/connector.js";
import type { FieldChange } from "../diff.js";
import type { Decision, Reason } from "../policy/evaluate.js";
import { migrations } from "./migrations.js";
import { loadSqlite } from "./sqlite.js";

/** Where a change is in its life. */
export type ChangeStatus =
  /** Waiting for a person to approve or reject it. */
  | "pending"
  /**
   * Being written to the CRM right now. Moving a change here claims it, so only one process
   * writes it. A change left here means a process stopped partway (see `Store.isStuck`).
   */
  | "applying"
  /** Written to the CRM. */
  | "applied"
  /** A person rejected it. */
  | "rejected"
  /** The rules blocked it. */
  | "denied"
  /** Writing it to the CRM failed. */
  | "failed"
  /** It was applied, then rolled back. */
  | "undone";

/**
 * How long a change can be "applying" before it counts as stuck. One write takes far less, even
 * with HubSpot's retries and timeouts.
 */
export const stuckAfterMinutes = 5;

/** Kinds of audit log entries. */
export type AuditEvent = "proposed" | "approved" | "rejected" | "applied" | "failed" | "undone";

export interface NewRequest {
  /** The agent's own ID for this request, so a retried request isn't stored twice. */
  id?: string;
  agent: string;
  decision: Decision;
  /** Reasons that apply to the whole request, such as the change limit. */
  reasons: Reason[];
  changes: NewChange[];
}

export interface NewChange {
  /** The change to write, with unchanged fields already dropped. */
  change: Change;
  diff: FieldChange[];
  decision: Decision;
  reasons: Reason[];
  status: ChangeStatus;
}

export interface StoredRequest {
  id: string;
  agent: string;
  decision: Decision;
  reasons: Reason[];
  createdAt: string;
  changes: StoredChange[];
}

export interface StoredChange {
  /** dealgate's ID for the change, counting up from 1. */
  id: number;
  requestId: string;
  /** Where the change sits in its request, from 0. */
  position: number;
  change: Change;
  /** The CRM record it affects. For a create, this is set once the record exists. */
  recordId: string | null;
  diff: FieldChange[];
  decision: Decision;
  reasons: Reason[];
  status: ChangeStatus;
  decidedBy: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChangeFilter {
  status?: ChangeStatus | readonly ChangeStatus[];
  requestId?: string;
  /** The most changes to return. Defaults to 100. */
  limit?: number;
}

export interface StatusUpdate {
  /** Only update the change if its status is currently one of these. */
  from: ChangeStatus | readonly ChangeStatus[];
  to: ChangeStatus;
  decidedBy?: string;
  /** Why it failed. `null` clears an earlier error. */
  error?: string | null;
  recordId?: string;
}

export interface Snapshot {
  changeId: number;
  record: CrmRecord;
  takenAt: string;
}

export interface NewAuditEntry {
  event: AuditEvent;
  actor: string;
  requestId?: string;
  changeId?: number;
  details?: Record<string, unknown>;
}

export interface AuditEntry {
  id: number;
  at: string;
  event: AuditEvent;
  actor: string;
  requestId: string | null;
  changeId: number | null;
  details: Record<string, unknown>;
}

export interface AuditFilter {
  requestId?: string;
  changeId?: number;
  /** Only entries after this one, for reading the log a page at a time. */
  afterId?: number;
  /** Return the newest entries first, for showing the latest activity. */
  newestFirst?: boolean;
  /** The most entries to return. Defaults to 100. */
  limit?: number;
}

export interface StoreOptions {
  /** The clock used for timestamps. Tests pass a fixed one. */
  now?: () => Date;
}

export type StoreErrorCode = "duplicate_request" | "snapshot_exists" | "newer_database";

export class StoreError extends Error {
  override readonly name = "StoreError";
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The database file's location inside a project: `<project>/.dealgate/dealgate.db`. */
export function databasePathFor(projectDir: string): string {
  return join(projectDir, ".dealgate", "dealgate.db");
}

/**
 * dealgate's local database: requests and their changes, the saved copy of each record
 * before it was written, and the audit log.
 *
 * Several dealgate processes can share one file. For example, the MCP server can add
 * changes while a person approves them from the CLI.
 */
export class Store {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  #inTransaction = false;

  private constructor(db: DatabaseSync, options: StoreOptions) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());

    // WAL lets the CLI read while the MCP server writes. busy_timeout waits for a lock held by
    // another process, so the caller doesn't get an error straight away.
    db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    this.#migrate();
  }

  /** Opens (or creates) the database at `path`, creating its folder if needed. */
  static open(path: string, options: StoreOptions = {}): Store {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    return Store.#connect(path, options);
  }

  /**
   * Opens the database in a project's `.dealgate/` folder. The folder gets its own
   * `.gitignore`, so CRM data stored in it is never committed by accident.
   */
  static openInProject(projectDir: string, options: StoreOptions = {}): Store {
    const path = databasePathFor(projectDir);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const ignoreFile = join(dirname(path), ".gitignore");
    if (!existsSync(ignoreFile)) {
      writeFileSync(ignoreFile, "# Local dealgate data, including copies of CRM records.\n*\n");
    }
    return Store.open(path, options);
  }

  /** A database that only lives in memory, for tests and demos. */
  static inMemory(options: StoreOptions = {}): Store {
    return Store.#connect(":memory:", options);
  }

  static #connect(path: string, options: StoreOptions): Store {
    const { DatabaseSync } = loadSqlite();
    const db = new DatabaseSync(path);
    try {
      return new Store(db, options);
    } catch (error) {
      // Don't leave the file open (and, on Windows, locked) if setup fails.
      db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  /**
   * Runs `fn` so that everything it writes is saved together or not at all. Calls inside
   * another transaction join it. `fn` must not be async.
   */
  transaction<T>(fn: () => T): T {
    if (this.#inTransaction) return fn();

    // IMMEDIATE takes the write lock up front, so two processes can't both read, then both
    // write based on what they read.
    this.#db.exec("BEGIN IMMEDIATE");
    this.#inTransaction = true;
    try {
      const result = fn();
      if (result instanceof Promise) {
        throw new Error("Store.transaction callbacks must not be async.");
      }
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    } finally {
      this.#inTransaction = false;
    }
  }

  /** Saves a request and its changes. Throws `StoreError` if the request ID is taken. */
  addRequest(request: NewRequest): StoredRequest {
    const id = request.id ?? randomUUID();
    return this.transaction(() => {
      if (this.#db.prepare("SELECT 1 FROM requests WHERE id = ?").get(id) !== undefined) {
        throw new StoreError("duplicate_request", `A request with ID "${id}" already exists.`);
      }

      const now = this.#timestamp();
      this.#db
        .prepare(
          "INSERT INTO requests (id, agent, decision, reasons, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(id, request.agent, request.decision, JSON.stringify(request.reasons), now);

      const insert = this.#db.prepare(
        `INSERT INTO changes
           (request_id, position, action, object, record_id, fields, diff, decision, reasons,
            status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const [position, item] of request.changes.entries()) {
        const { change } = item;
        insert.run(
          id,
          position,
          change.action,
          change.object,
          change.action === "create" ? null : change.recordId,
          JSON.stringify(change.action === "delete" ? {} : change.fields),
          JSON.stringify(item.diff),
          item.decision,
          JSON.stringify(item.reasons),
          item.status,
          now,
          now,
        );
      }

      const stored = this.getRequest(id);
      if (stored === undefined) throw new Error(`Request "${id}" vanished while being saved.`);
      return stored;
    });
  }

  getRequest(id: string): StoredRequest | undefined {
    const row = this.#db.prepare("SELECT * FROM requests WHERE id = ?").get(id) as
      | RequestRow
      | undefined;
    if (row === undefined) return undefined;
    return {
      id: row.id,
      agent: row.agent,
      decision: row.decision,
      reasons: JSON.parse(row.reasons),
      createdAt: row.created_at,
      changes: this.listChanges({ requestId: id, limit: Number.MAX_SAFE_INTEGER }),
    };
  }

  getChange(id: number): StoredChange | undefined {
    const row = this.#db.prepare("SELECT * FROM changes WHERE id = ?").get(id) as
      | ChangeRow
      | undefined;
    return row === undefined ? undefined : toStoredChange(row);
  }

  /** Changes matching the filter, oldest first. */
  listChanges(filter: ChangeFilter = {}): StoredChange[] {
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (filter.status !== undefined) {
      const statuses = typeof filter.status === "string" ? [filter.status] : filter.status;
      where.push(`status IN (${statuses.map(() => "?").join(", ")})`);
      params.push(...statuses);
    }
    if (filter.requestId !== undefined) {
      where.push("request_id = ?");
      params.push(filter.requestId);
    }

    const sql = `SELECT * FROM changes ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
                 ORDER BY id LIMIT ?`;
    const rows = this.#db
      .prepare(sql)
      .all(...params, filter.limit ?? 100) as unknown as ChangeRow[];
    return rows.map(toStoredChange);
  }

  /**
   * Moves a change to a new status, but only if its status is currently one of `from`.
   * Returns false if it wasn't, for example because someone else approved it first.
   */
  setStatus(id: number, update: StatusUpdate): boolean {
    const from = typeof update.from === "string" ? [update.from] : update.from;
    const result = this.#db
      .prepare(
        `UPDATE changes
            SET status = ?, updated_at = ?,
                decided_by = COALESCE(?, decided_by),
                error = CASE WHEN ? THEN ? ELSE error END,
                record_id = COALESCE(?, record_id)
          WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
      )
      .run(
        update.to,
        this.#timestamp(),
        update.decidedBy ?? null,
        update.error === undefined ? 0 : 1,
        update.error ?? null,
        update.recordId ?? null,
        id,
        ...from,
      );
    return Number(result.changes) === 1;
  }

  /**
   * True if dealgate doesn't know whether a change reached the CRM, so a person has to settle it:
   * - it was left in "applying" so long that dealgate must have stopped partway, or
   * - it failed without a clear answer from the CRM. The audit log's latest entry for it says so.
   */
  isStuck(change: StoredChange): boolean {
    if (change.status === "applying") {
      return this.#now().getTime() - Date.parse(change.updatedAt) >= stuckAfterMinutes * 60_000;
    }
    if (change.status !== "failed") return false;
    const [latest] = this.listAudit({ changeId: change.id, newestFirst: true, limit: 1 });
    return latest?.details.mayBeApplied === true;
  }

  /** Saves the record as it was before a change was written. Each change gets one copy. */
  saveSnapshot(changeId: number, record: CrmRecord): Snapshot {
    return this.transaction(() => {
      if (this.getSnapshot(changeId) !== undefined) {
        throw new StoreError(
          "snapshot_exists",
          `Change ${changeId} already has a saved copy of its record.`,
        );
      }
      const takenAt = this.#timestamp();
      this.#db
        .prepare("INSERT INTO snapshots (change_id, record, taken_at) VALUES (?, ?, ?)")
        .run(changeId, JSON.stringify(record), takenAt);
      return { changeId, record: structuredClone(record), takenAt };
    });
  }

  getSnapshot(changeId: number): Snapshot | undefined {
    const row = this.#db.prepare("SELECT * FROM snapshots WHERE change_id = ?").get(changeId) as
      | SnapshotRow
      | undefined;
    if (row === undefined) return undefined;
    return { changeId: row.change_id, record: JSON.parse(row.record), takenAt: row.taken_at };
  }

  /** Adds an entry to the audit log. Entries can never be changed or removed. */
  appendAudit(entry: NewAuditEntry): AuditEntry {
    const row = this.#db
      .prepare(
        `INSERT INTO audit_log (at, event, actor, request_id, change_id, details)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        this.#timestamp(),
        entry.event,
        entry.actor,
        entry.requestId ?? null,
        entry.changeId ?? null,
        JSON.stringify(entry.details ?? {}),
      ) as unknown as AuditRow;
    return toAuditEntry(row);
  }

  /** Audit log entries matching the filter, oldest first. */
  listAudit(filter: AuditFilter = {}): AuditEntry[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.requestId !== undefined) {
      where.push("request_id = ?");
      params.push(filter.requestId);
    }
    if (filter.changeId !== undefined) {
      where.push("change_id = ?");
      params.push(filter.changeId);
    }
    if (filter.afterId !== undefined) {
      where.push("id > ?");
      params.push(filter.afterId);
    }

    const sql = `SELECT * FROM audit_log ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
                 ORDER BY id ${filter.newestFirst ? "DESC" : "ASC"} LIMIT ?`;
    const rows = this.#db.prepare(sql).all(...params, filter.limit ?? 100) as unknown as AuditRow[];
    return rows.map(toAuditEntry);
  }

  #timestamp(): string {
    return this.#now().toISOString();
  }

  #migrate(): void {
    // Inside one write transaction, so two processes opening a new file at the same moment
    // can't both run the same migration.
    this.transaction(() => {
      const { user_version: version } = this.#db.prepare("PRAGMA user_version").get() as {
        user_version: number;
      };
      if (version > migrations.length) {
        throw new StoreError(
          "newer_database",
          `This database was created by a newer version of dealgate (schema ${version}; this version supports up to ${migrations.length}). Upgrade dealgate to use it.`,
        );
      }
      for (const [index, sql] of migrations.entries()) {
        if (index < version) continue;
        this.#db.exec(sql);
        this.#db.exec(`PRAGMA user_version = ${index + 1}`);
      }
    });
  }
}

interface RequestRow {
  id: string;
  agent: string;
  decision: Decision;
  reasons: string;
  created_at: string;
}

interface ChangeRow {
  id: number;
  request_id: string;
  position: number;
  action: Change["action"];
  object: string;
  record_id: string | null;
  fields: string;
  diff: string;
  decision: Decision;
  reasons: string;
  status: ChangeStatus;
  decided_by: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface SnapshotRow {
  change_id: number;
  record: string;
  taken_at: string;
}

interface AuditRow {
  id: number;
  at: string;
  event: AuditEvent;
  actor: string;
  request_id: string | null;
  change_id: number | null;
  details: string;
}

function toStoredChange(row: ChangeRow): StoredChange {
  const fields = JSON.parse(row.fields) as Record<string, FieldValue>;
  let change: Change;
  if (row.action === "create") {
    change = { action: "create", object: row.object, fields };
  } else {
    // The table's CHECK constraint guarantees updates and deletes have a record ID.
    const recordId = row.record_id ?? "";
    change =
      row.action === "update"
        ? { action: "update", object: row.object, recordId, fields }
        : { action: "delete", object: row.object, recordId };
  }

  return {
    id: row.id,
    requestId: row.request_id,
    position: row.position,
    change,
    recordId: row.record_id,
    diff: JSON.parse(row.diff),
    decision: row.decision,
    reasons: JSON.parse(row.reasons),
    status: row.status,
    decidedBy: row.decided_by,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toAuditEntry(row: AuditRow): AuditEntry {
  return {
    id: row.id,
    at: row.at,
    event: row.event,
    actor: row.actor,
    requestId: row.request_id,
    changeId: row.change_id,
    details: JSON.parse(row.details),
  };
}
