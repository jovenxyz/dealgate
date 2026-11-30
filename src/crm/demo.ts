import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FieldValue } from "../change.js";
import { sameValue } from "../diff.js";
import { loadSqlite } from "../store/sqlite.js";
import { type Connector, CrmError, type CrmRecord, type SearchQuery } from "./connector.js";
import { demoRecords } from "./demo-data.js";
import { compareIds, toCrmValues } from "./values.js";

const objects = ["contacts", "companies", "deals"];
const firstNewId = 1000;

/** Where the demo CRM lives inside a project: `<project>/.dealgate/demo-crm.db`. */
export function demoCrmPathFor(projectDir: string): string {
  return join(projectDir, ".dealgate", "demo-crm.db");
}

/**
 * A made-up CRM kept in a SQLite file, for trying dealgate without a real CRM account.
 *
 * It behaves like the in-memory fake (`MemoryConnector`), but because it's a file, the CLI
 * and the MCP server see the same records. A new file starts with the demo companies,
 * contacts and deals; delete the file to start over.
 */
export class DemoConnector implements Connector {
  readonly crm = "demo";
  readonly #db: DatabaseSync;

  private constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.#transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS records (
          object  TEXT NOT NULL,
          id      TEXT NOT NULL,
          fields  TEXT NOT NULL,  -- JSON
          PRIMARY KEY (object, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS settings (
          key    TEXT PRIMARY KEY,
          value  INTEGER NOT NULL
        ) STRICT;
      `);
      const seeded = db.prepare("SELECT value FROM settings WHERE key = 'next_id'").get();
      if (seeded === undefined) {
        const insert = db.prepare("INSERT INTO records (object, id, fields) VALUES (?, ?, ?)");
        for (const record of demoRecords()) {
          insert.run(record.object, record.id, JSON.stringify(toCrmValues(record.fields)));
        }
        db.prepare("INSERT INTO settings (key, value) VALUES ('next_id', ?)").run(firstNewId);
      }
    });
  }

  /** Opens the demo CRM file, creating it with the demo records if it doesn't exist. */
  static open(path: string): DemoConnector {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    return DemoConnector.#connect(path);
  }

  /** A demo CRM that only lives in memory, for tests. */
  static inMemory(): DemoConnector {
    return DemoConnector.#connect(":memory:");
  }

  static #connect(path: string): DemoConnector {
    const { DatabaseSync } = loadSqlite();
    const db = new DatabaseSync(path);
    try {
      return new DemoConnector(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  async get(
    object: string,
    id: string,
    fields?: readonly string[],
  ): Promise<CrmRecord | undefined> {
    const record = this.#find(object, id);
    if (record === undefined || fields === undefined) return record;
    return {
      object,
      id,
      fields: Object.fromEntries(
        fields.map((field) => [
          field,
          Object.hasOwn(record.fields, field) ? (record.fields[field] ?? null) : null,
        ]),
      ),
    };
  }

  async search(object: string, query: SearchQuery = {}): Promise<CrmRecord[]> {
    this.#checkObject(object);
    const where = Object.entries(query.where ?? {});
    const rows = this.#db
      .prepare("SELECT id, fields FROM records WHERE object = ?")
      .all(object) as unknown as RecordRow[];

    return rows
      .map((row) => toRecord(object, row))
      .sort((a, b) => compareIds(a.id, b.id))
      .filter((record) =>
        where.every(([field, value]) =>
          sameValue(Object.hasOwn(record.fields, field) ? record.fields[field] : null, value),
        ),
      )
      .slice(0, Math.max(0, query.limit ?? 100));
  }

  async create(object: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    this.#checkObject(object);
    return this.#transaction(() => {
      const { value } = this.#db
        .prepare("SELECT value FROM settings WHERE key = 'next_id'")
        .get() as { value: number };
      const id = String(value);
      const stored = toCrmValues(fields);
      this.#db
        .prepare("INSERT INTO records (object, id, fields) VALUES (?, ?, ?)")
        .run(object, id, JSON.stringify(stored));
      this.#db.prepare("UPDATE settings SET value = value + 1 WHERE key = 'next_id'").run();
      return { object, id, fields: stored };
    });
  }

  async update(object: string, id: string, fields: Record<string, FieldValue>): Promise<CrmRecord> {
    return this.#transaction(() => {
      const record = this.#existing(object, id);
      const merged = { ...record.fields, ...toCrmValues(fields) };
      this.#db
        .prepare("UPDATE records SET fields = ? WHERE object = ? AND id = ?")
        .run(JSON.stringify(merged), object, id);
      return { object, id, fields: merged };
    });
  }

  async delete(object: string, id: string): Promise<void> {
    this.#transaction(() => {
      this.#existing(object, id);
      this.#db.prepare("DELETE FROM records WHERE object = ? AND id = ?").run(object, id);
    });
  }

  #find(object: string, id: string): CrmRecord | undefined {
    this.#checkObject(object);
    const row = this.#db
      .prepare("SELECT id, fields FROM records WHERE object = ? AND id = ?")
      .get(object, id) as RecordRow | undefined;
    return row === undefined ? undefined : toRecord(object, row);
  }

  #existing(object: string, id: string): CrmRecord {
    const record = this.#find(object, id);
    if (record === undefined) {
      throw new CrmError("not_found", `There is no ${object} record with ID ${id}.`);
    }
    return record;
  }

  #checkObject(object: string): void {
    if (!objects.includes(object)) {
      throw new CrmError(
        "unknown_object",
        `This CRM has no object "${object}" (it has ${objects.join(", ")}).`,
      );
    }
  }

  /** Runs `fn` inside a write transaction, so two processes can't interleave their writes. */
  #transaction<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}

interface RecordRow {
  id: string;
  fields: string;
}

function toRecord(object: string, row: RecordRow): CrmRecord {
  return { object, id: row.id, fields: JSON.parse(row.fields) };
}
