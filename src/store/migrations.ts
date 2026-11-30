/**
 * Database schema changes, applied in order. The database's `user_version` records how many
 * have run. Never edit a migration that has shipped; add a new one instead.
 */
export const migrations: readonly string[] = [
  // 1: requests, changes, saved copies and the audit log.
  `
  -- One call from an agent, with one or more changes.
  CREATE TABLE requests (
    id          TEXT PRIMARY KEY,
    agent       TEXT NOT NULL,
    decision    TEXT NOT NULL CHECK (decision IN ('allow', 'approve', 'deny')),
    reasons     TEXT NOT NULL,  -- JSON: request-wide reasons, such as the change limit
    created_at  TEXT NOT NULL
  ) STRICT;

  -- Each change an agent asked for. IDs count up (1, 2, 3...) and are never reused.
  CREATE TABLE changes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id  TEXT NOT NULL REFERENCES requests (id),
    position    INTEGER NOT NULL,
    action      TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
    object      TEXT NOT NULL,
    record_id   TEXT,           -- set for updates and deletes; set for creates once applied
    fields      TEXT NOT NULL,  -- JSON: the fields to write, after dropping unchanged ones
    diff        TEXT NOT NULL,  -- JSON: before/after for each field
    decision    TEXT NOT NULL CHECK (decision IN ('allow', 'approve', 'deny')),
    reasons     TEXT NOT NULL,  -- JSON
    status      TEXT NOT NULL CHECK (status IN
                  ('pending', 'applying', 'applied', 'rejected', 'denied', 'failed', 'undone')),
    decided_by  TEXT,           -- the person who approved or rejected it
    error       TEXT,           -- why it failed, if it did
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    UNIQUE (request_id, position),
    CHECK (action = 'create' OR record_id IS NOT NULL)
  ) STRICT;

  CREATE INDEX changes_by_status ON changes (status, id);

  -- The record as it was just before dealgate wrote to it. Undo restores from this.
  CREATE TABLE snapshots (
    change_id  INTEGER PRIMARY KEY REFERENCES changes (id),
    record     TEXT NOT NULL,  -- JSON
    taken_at   TEXT NOT NULL
  ) STRICT;

  -- Everything that happened, in order. Entries can be added but never changed or removed.
  CREATE TABLE audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          TEXT NOT NULL,
    event       TEXT NOT NULL,
    actor       TEXT NOT NULL,  -- the agent or person responsible
    request_id  TEXT REFERENCES requests (id),
    change_id   INTEGER REFERENCES changes (id),
    details     TEXT NOT NULL   -- JSON
  ) STRICT;

  CREATE INDEX audit_log_by_change ON audit_log (change_id, id);

  CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN
    SELECT RAISE(ABORT, 'audit log entries cannot be changed');
  END;

  CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN
    SELECT RAISE(ABORT, 'audit log entries cannot be deleted');
  END;
  `,
];
