import type { Change, FieldValue } from "../change.js";
import { type Connector, CrmError, type CrmRecord } from "../crm/connector.js";
import { type Diff, diffChange, type FieldChange, sameValue } from "../diff.js";
import { type Decision, evaluateChanges, type Reason, strictest } from "../policy/evaluate.js";
import { isHiddenField } from "../policy/hidden.js";
import type { Policy } from "../policy/schema.js";
import {
  type ChangeStatus,
  type Store,
  type StoredChange,
  type StoredRequest,
  StoreError,
  stuckAfterMinutes,
} from "../store/store.js";

export interface GateOptions {
  policy: Policy;
  connector: Connector;
  store: Store;
}

export interface ProposeInput {
  /** The agent's name, as it should appear in the audit log. */
  agent: string;
  changes: readonly Change[];
  /**
   * The agent's own ID for this request. Sending the same ID again returns the first result
   * instead of running the changes twice, so retries are safe.
   */
  requestId?: string;
  /** Work out what would happen without saving or writing anything. */
  dryRun?: boolean;
}

export interface ChangeResult {
  /** dealgate's ID for the change. `null` in a dry run. */
  id: number | null;
  /** Where the change is now. `null` in a dry run. */
  status: ChangeStatus | null;
  /** The change, with fields that wouldn't change removed. */
  change: Change;
  /** The CRM record it affects. For a create, set once the record exists. */
  recordId: string | null;
  diff: FieldChange[];
  decision: Decision;
  reasons: Reason[];
  /** Why the change failed, if it did. */
  error: string | null;
}

export interface ProposeResult {
  /** `null` in a dry run. */
  requestId: string | null;
  /** The strictest decision in the request. */
  decision: Decision;
  /** Reasons that apply to the whole request. */
  reasons: Reason[];
  changes: ChangeResult[];
  dryRun: boolean;
  /** True when this request ID was seen before. The result is the earlier one; nothing ran again. */
  repeated: boolean;
}

export interface SkippedField {
  field: string;
  /** The value dealgate wrote. */
  expected: FieldValue;
  /** The value now, set by someone else since. */
  current: FieldValue;
}

export interface UndoResult {
  changeId: number;
  /** Fields put back: `before` is the value now, `after` the restored value. */
  restored: FieldChange[];
  /** Fields left alone because someone changed them after dealgate wrote them. */
  skipped: SkippedField[];
  /** For an undone create: the record that was deleted. */
  deletedRecordId?: string;
  /** For an undone delete: the new record. The CRM gives it a new ID. */
  recreatedRecordId?: string;
}

/** What the CRM says about a change that may or may not have reached it. */
export interface StuckCheck {
  changeId: number;
  change: Change;
  /**
   * False when dealgate stopped before it started writing, so the change can't have been
   * applied. For a create there's no way to tell, so it's always true.
   */
  started: boolean;
  /** Whether the change looks applied. A person decides; this is only what the CRM shows. */
  looksApplied: "yes" | "no" | "unclear";
  /** For an update: each field's value before, the value asked for, and its value now. */
  fields: (FieldChange & { current: FieldValue })[];
  /** For a create: records with the same values in the `matchedOn` fields. */
  similarRecordIds: string[];
  matchedOn: string[];
}

/** A person's answer to "did this change reach the CRM?" */
export type Resolution =
  /** It did. A create needs the ID of the record it made, so it can be undone. */
  { outcome: "applied"; recordId?: string } | { outcome: "failed" };

export type GateErrorCode =
  | "invalid_request"
  | "unknown_change"
  | "wrong_status"
  | "record_missing"
  | "edited_since";

/** The gate refused an action, with a message a person or an agent can act on. */
export class GateError extends Error {
  override readonly name = "GateError";
  readonly code: GateErrorCode;

  constructor(code: GateErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const blockedRequest: Reason = {
  decision: "deny",
  message:
    "Nothing in this request was run, because at least one change is blocked. Send it again without the blocked changes.",
};

/**
 * The core of dealgate. Agents propose changes; the gate reads the CRM, works out what would
 * really change, checks the rules, and then applies the change, holds it for a person, or
 * blocks it. People approve, reject and undo through the gate too. Everything is recorded in
 * the store's audit log.
 */
export class Gate {
  readonly #policy: Policy;
  readonly #connector: Connector;
  readonly #store: Store;

  constructor(options: GateOptions) {
    this.#policy = options.policy;
    this.#connector = options.connector;
    this.#store = options.store;
  }

  /**
   * Handles a request from an agent:
   * - If any change is blocked, nothing in the request runs.
   * - If the request has more changes than the limit, all of it waits for approval.
   * - Otherwise, allowed changes run now and the rest wait for approval, each on its own.
   *
   * Throws `CrmError` if a record doesn't exist or the CRM has no such object. Nothing is
   * saved in that case.
   */
  async propose(input: ProposeInput): Promise<ProposeResult> {
    if (input.agent.trim() === "") {
      throw new GateError("invalid_request", "The agent name must not be empty.");
    }
    if (input.changes.length === 0) {
      throw new GateError("invalid_request", "A request needs at least one change.");
    }

    if (!input.dryRun && input.requestId !== undefined) {
      const earlier = this.#store.getRequest(input.requestId);
      if (earlier !== undefined) return requestResult(earlier, true);
    }

    // Read every record first. Nothing is saved until all of them check out.
    const prepared: { diff: Diff; current: CrmRecord | undefined }[] = [];
    for (const change of input.changes) {
      const current = await this.#read(change);
      prepared.push({ diff: diffChange(change, current), current });
    }

    const evaluation = evaluateChanges(
      this.#policy,
      prepared.map((p) => p.diff.change),
    );
    const blocked = evaluation.decision === "deny";
    const overLimit = strictest(evaluation.reasons.map((r) => r.decision)) !== "allow";
    const reasons = blocked ? [...evaluation.reasons, blockedRequest] : evaluation.reasons;

    const items = prepared.map((p, index) => {
      const result = evaluation.changes[index];
      if (result === undefined) throw new Error("Missing evaluation for a change.");
      const status: ChangeStatus = blocked
        ? "denied"
        : overLimit || result.decision === "approve"
          ? "pending"
          : "applying";
      return { ...p, ...result, status };
    });

    if (input.dryRun) {
      return {
        requestId: null,
        decision: evaluation.decision,
        reasons,
        changes: items.map((item) => ({
          id: null,
          status: null,
          change: item.diff.change,
          recordId: item.diff.change.action === "create" ? null : item.diff.change.recordId,
          diff: item.diff.fields,
          decision: item.decision,
          reasons: item.reasons,
          error: null,
        })),
        dryRun: true,
        repeated: false,
      };
    }

    let stored: StoredRequest;
    try {
      stored = this.#store.transaction(() => {
        const request = this.#store.addRequest({
          ...(input.requestId === undefined ? {} : { id: input.requestId }),
          agent: input.agent,
          decision: evaluation.decision,
          reasons,
          changes: items.map((item) => ({
            change: item.diff.change,
            diff: item.diff.fields,
            decision: item.decision,
            reasons: item.reasons,
            status: item.status,
          })),
        });
        for (const change of request.changes) {
          this.#store.appendAudit({
            event: "proposed",
            actor: input.agent,
            requestId: request.id,
            changeId: change.id,
            details: { decision: change.decision, status: change.status },
          });
        }
        return request;
      });
    } catch (error) {
      // Another process saved the same request ID between our check and now.
      if (error instanceof StoreError && error.code === "duplicate_request" && input.requestId) {
        const earlier = this.#store.getRequest(input.requestId);
        if (earlier !== undefined) return requestResult(earlier, true);
      }
      throw error;
    }

    // Apply allowed changes in the order the agent sent them.
    for (const [index, change] of stored.changes.entries()) {
      if (change.status === "applying") {
        await this.#apply(change, input.agent, items[index]?.current);
      }
    }
    return requestResult(this.#requireRequest(stored.id), false);
  }

  /**
   * Approves a change that's waiting and writes it to the CRM. If the record changed since the
   * agent asked, nothing is written and the change is marked failed, so a person can re-check.
   */
  async approve(changeId: number, actor: string): Promise<ChangeResult> {
    const change = this.#requireChange(changeId);
    const claimed = this.#store.transaction(() => {
      if (!this.#store.setStatus(changeId, { from: "pending", to: "applying", decidedBy: actor })) {
        return false;
      }
      this.#store.appendAudit({
        event: "approved",
        actor,
        requestId: change.requestId,
        changeId,
      });
      return true;
    });
    if (!claimed) throw this.#wrongStatus(changeId, "approved");

    await this.#apply({ ...change, status: "applying" }, actor, undefined);
    return changeResult(this.#requireChange(changeId));
  }

  /** Rejects a change that's waiting. Nothing is written to the CRM. */
  reject(changeId: number, actor: string, note?: string): ChangeResult {
    const change = this.#requireChange(changeId);
    const rejected = this.#store.transaction(() => {
      if (!this.#store.setStatus(changeId, { from: "pending", to: "rejected", decidedBy: actor })) {
        return false;
      }
      this.#store.appendAudit({
        event: "rejected",
        actor,
        requestId: change.requestId,
        changeId,
        details: note === undefined ? {} : { note },
      });
      return true;
    });
    if (!rejected) throw this.#wrongStatus(changeId, "rejected");
    return changeResult(this.#requireChange(changeId));
  }

  /**
   * Rolls back an applied change.
   * - Update: puts back each field that still has the value dealgate wrote. Fields someone
   *   changed since are left alone and reported.
   * - Create: deletes the record, unless someone edited it since.
   * - Delete: creates the record again from the saved copy. The CRM gives it a new ID.
   */
  async undo(changeId: number, actor: string): Promise<UndoResult> {
    const stored = this.#requireChange(changeId);
    if (stored.status !== "applied") throw this.#wrongStatus(changeId, "undone");

    const { change } = stored;
    const result: UndoResult = { changeId, restored: [], skipped: [] };

    if (change.action === "update") {
      await this.#undoUpdate(stored, change, result);
    } else if (change.action === "create") {
      await this.#undoCreate(stored, change.object, result);
    } else {
      await this.#undoDelete(stored, change.object, result);
    }

    const marked = this.#store.transaction(() => {
      if (!this.#store.setStatus(changeId, { from: "applied", to: "undone" })) return false;
      this.#store.appendAudit({
        event: "undone",
        actor,
        requestId: stored.requestId,
        changeId,
        details: { ...result },
      });
      return true;
    });
    if (!marked) throw this.#wrongStatus(changeId, "undone");
    return result;
  }

  /**
   * Checks the CRM for a stuck change (see `Store.isStuck`), so a person can decide what
   * happened to it. Writes nothing.
   */
  async inspectStuck(changeId: number): Promise<StuckCheck> {
    const stored = this.#requireStuck(changeId);
    const { change } = stored;
    const check: StuckCheck = {
      changeId,
      change,
      started: this.#mayHaveWritten(stored),
      looksApplied: "unclear",
      fields: [],
      similarRecordIds: [],
      matchedOn: [],
    };
    if (!check.started) return { ...check, looksApplied: "no" };

    if (change.action === "create") {
      const where = searchableFields(change.fields);
      check.matchedOn = Object.keys(where);
      if (check.matchedOn.length > 0) {
        const similar = await this.#connector.search(change.object, { where, limit: 10 });
        check.similarRecordIds = similar.map((record) => record.id);
      }
      return check;
    }

    const names = change.action === "update" ? stored.diff.map((f) => f.field) : [];
    const record = await this.#connector.get(change.object, change.recordId, names);
    if (change.action === "delete") {
      return { ...check, looksApplied: record === undefined ? "yes" : "no" };
    }
    if (record === undefined) return check;

    const fields = stored.diff.map((f) => ({ ...f, current: fieldValue(record, f.field) }));
    const looksApplied = fields.every((f) => sameValue(f.current, f.after))
      ? "yes"
      : fields.every((f) => sameValue(f.current, f.before))
        ? "no"
        : "unclear";
    return { ...check, fields, looksApplied };
  }

  /**
   * Settles a stuck change the way a person says it ended. Writes nothing to the CRM. Refuses
   * "applied" when that can't be true.
   */
  async resolve(changeId: number, actor: string, resolution: Resolution): Promise<ChangeResult> {
    const stored = this.#requireStuck(changeId);
    const recordId = resolution.outcome === "applied" ? resolution.recordId : undefined;
    if (resolution.outcome === "applied") await this.#checkApplied(stored, recordId);

    const error =
      resolution.outcome === "failed"
        ? "A person checked, and this change isn't in the CRM. Send it again, as a new request, if it's still wanted."
        : null;
    this.#store.transaction(() => {
      // Check again: someone else may have settled it while we read the CRM.
      this.#requireStuck(changeId);
      this.#store.setStatus(changeId, {
        from: ["applying", "failed"],
        to: resolution.outcome,
        error,
        ...(recordId === undefined ? {} : { recordId }),
      });
      this.#store.appendAudit({
        event: resolution.outcome,
        actor,
        requestId: stored.requestId,
        changeId,
        details: {
          resolved: true,
          ...(recordId === undefined ? {} : { recordId }),
          ...(error === null ? {} : { error }),
        },
      });
    });
    return changeResult(this.#requireChange(changeId));
  }

  /** Throws if a stuck change can't have been applied the way a person says it was. */
  async #checkApplied(stored: StoredChange, recordId: string | undefined): Promise<void> {
    const { change, id } = stored;
    if (change.action === "create") {
      if (recordId === undefined) {
        throw new GateError(
          "invalid_request",
          `Change ${id} creates a ${change.object} record, so marking it applied needs that record's ID (--record). Undo uses it.`,
        );
      }
      if ((await this.#connector.get(change.object, recordId, [])) === undefined) {
        throw new GateError("record_missing", `There is no ${change.object} record ${recordId}.`);
      }
      return;
    }

    if (recordId !== undefined) {
      throw new GateError(
        "invalid_request",
        `Change ${id} is for ${change.object} record ${change.recordId}. Only creates need a record ID (--record).`,
      );
    }
    if (!this.#mayHaveWritten(stored)) {
      throw new GateError(
        "invalid_request",
        `dealgate stopped before it started writing change ${id}, so it can't have been applied. Mark it failed instead.`,
      );
    }
    if (
      change.action === "delete" &&
      (await this.#connector.get(change.object, change.recordId, [])) !== undefined
    ) {
      throw new GateError(
        "invalid_request",
        `The ${change.object} record ${change.recordId} still exists, so change ${id} can't be marked applied. Mark it failed instead.`,
      );
    }
  }

  /**
   * Whether a stuck change may have reached the CRM. Updates and deletes save a copy of the
   * record just before writing, so without one, nothing was written.
   */
  #mayHaveWritten(stored: StoredChange): boolean {
    return stored.change.action === "create" || this.#store.getSnapshot(stored.id) !== undefined;
  }

  async #undoUpdate(
    stored: StoredChange,
    change: Extract<Change, { action: "update" }>,
    result: UndoResult,
  ): Promise<void> {
    if (stored.diff.length === 0) return;

    const current = await this.#connector.get(
      change.object,
      change.recordId,
      stored.diff.map((f) => f.field),
    );
    if (current === undefined) {
      throw new GateError(
        "record_missing",
        `The ${change.object} record ${change.recordId} no longer exists, so change ${stored.id} can't be undone.`,
      );
    }

    for (const { field, before, after } of stored.diff) {
      const now = fieldValue(current, field);
      if (sameValue(now, after)) {
        result.restored.push({ field, before: now, after: before });
      } else {
        result.skipped.push({ field, expected: after, current: now });
      }
    }
    if (result.restored.length > 0) {
      await this.#connector.update(
        change.object,
        change.recordId,
        Object.fromEntries(result.restored.map((f) => [f.field, f.after])),
      );
    }
  }

  async #undoCreate(stored: StoredChange, object: string, result: UndoResult): Promise<void> {
    const recordId = stored.recordId;
    if (recordId === null) throw new Error(`Applied change ${stored.id} has no record ID.`);

    const current = await this.#connector.get(
      object,
      recordId,
      stored.diff.map((f) => f.field),
    );
    // Already gone: there's nothing left to undo.
    if (current === undefined) return;

    const edited = stored.diff.filter((f) => !sameValue(fieldValue(current, f.field), f.after));
    if (edited.length > 0) {
      const fields = edited.map((f) => f.field).join(", ");
      throw new GateError(
        "edited_since",
        `The ${object} record ${recordId} was edited after dealgate created it (${fields}), so it wasn't deleted. Undo those changes first, or delete it in the CRM.`,
      );
    }
    await this.#connector.delete(object, recordId);
    result.deletedRecordId = recordId;
  }

  async #undoDelete(stored: StoredChange, object: string, result: UndoResult): Promise<void> {
    const snapshot = this.#store.getSnapshot(stored.id);
    if (snapshot === undefined) {
      throw new Error(`Change ${stored.id} has no saved copy of the deleted record.`);
    }
    const fields = Object.fromEntries(
      Object.entries(snapshot.record.fields).filter(([, value]) => !sameValue(value, null)),
    );
    const created = await this.#connector.create(object, fields);
    result.recreatedRecordId = created.id;
    result.restored = Object.entries(fields).map(([field, value]) => ({
      field,
      before: null,
      after: value,
    }));
  }

  /** Reads the record a change targets: just the changed fields for an update, all of it for a delete. */
  async #read(change: Change): Promise<CrmRecord | undefined> {
    switch (change.action) {
      case "create":
        return undefined;
      case "update":
        return this.#connector.get(change.object, change.recordId, Object.keys(change.fields));
      case "delete":
        return this.#connector.get(change.object, change.recordId);
    }
  }

  /**
   * Writes a change the caller has already moved to "applying", then marks it applied or
   * failed. `current` is the record as just read; without it (approvals), the record is read
   * again and checked for changes made since the agent asked.
   */
  async #apply(stored: StoredChange, actor: string, current: CrmRecord | undefined): Promise<void> {
    const { change, id, requestId } = stored;
    let writing = false;
    try {
      let record = current;
      if (change.action !== "create" && record === undefined) {
        record = await this.#connector.get(
          change.object,
          change.recordId,
          change.action === "update" ? stored.diff.map((f) => f.field) : undefined,
        );
        if (record === undefined) {
          throw new GateError(
            "record_missing",
            `The ${change.object} record ${change.recordId} no longer exists. Nothing was written.`,
          );
        }
        assertUnchanged(this.#policy, record, stored.diff);
      }

      // A person may have resolved this change while it was queued or being read. If so, it's
      // no longer ours to write. Setting the status again also restarts the "stuck" clock.
      const claimed = this.#store.transaction(() => {
        if (!this.#store.setStatus(id, { from: "applying", to: "applying" })) return false;
        if (record !== undefined) this.#store.saveSnapshot(id, record);
        return true;
      });
      if (!claimed) return;

      writing = true;
      let recordId: string | undefined;
      if (change.action === "create") {
        recordId = (await this.#connector.create(change.object, change.fields)).id;
      } else if (change.action === "update") {
        if (Object.keys(change.fields).length > 0) {
          await this.#connector.update(change.object, change.recordId, change.fields);
        }
      } else {
        await this.#connector.delete(change.object, change.recordId);
      }

      this.#store.transaction(() => {
        this.#store.setStatus(id, {
          from: "applying",
          to: "applied",
          ...(recordId === undefined ? {} : { recordId }),
        });
        this.#store.appendAudit({
          event: "applied",
          actor,
          requestId,
          changeId: id,
          details: recordId === undefined ? {} : { recordId },
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Unless the CRM clearly refused the write, it may have happened. A person can settle it.
      const refused = error instanceof CrmError && error.code !== "unavailable";
      const mayBeApplied = writing && !refused;
      this.#store.transaction(() => {
        this.#store.setStatus(id, { from: "applying", to: "failed", error: message });
        this.#store.appendAudit({
          event: "failed",
          actor,
          requestId,
          changeId: id,
          details: { error: message, ...(mayBeApplied ? { mayBeApplied } : {}) },
        });
      });
    }
  }

  #requireChange(changeId: number): StoredChange {
    const change = this.#store.getChange(changeId);
    if (change === undefined) {
      throw new GateError("unknown_change", `There is no change ${changeId}.`);
    }
    return change;
  }

  #requireStuck(changeId: number): StoredChange {
    const change = this.#requireChange(changeId);
    if (this.#store.isStuck(change)) return change;
    if (change.status === "applying") {
      throw new GateError(
        "wrong_status",
        `dealgate may still be writing change ${changeId}. If it hasn't finished ${stuckAfterMinutes} minutes after it started, try again.`,
      );
    }
    throw this.#wrongStatus(changeId, "resolved");
  }

  #requireRequest(requestId: string): StoredRequest {
    const request = this.#store.getRequest(requestId);
    if (request === undefined) throw new Error(`Request "${requestId}" is missing.`);
    return request;
  }

  #wrongStatus(changeId: number, verb: string): GateError {
    const status = this.#requireChange(changeId).status;
    return new GateError(
      "wrong_status",
      `Change ${changeId} is ${describeStatus(status)}, so it can't be ${verb}.`,
    );
  }
}

/**
 * Throws if the record no longer has the "before" values the change was proposed against.
 * Agents can read the message (through the MCP server), so it leaves out hidden fields' values.
 */
function assertUnchanged(policy: Policy, record: CrmRecord, diff: readonly FieldChange[]): void {
  const changed = diff.filter((f) => !sameValue(fieldValue(record, f.field), f.before));
  if (changed.length === 0) return;

  const details = changed
    .map((f) =>
      isHiddenField(policy, record.object, f.field)
        ? `${record.object}.${f.field} has changed (it's hidden, so its value isn't shown)`
        : `${record.object}.${f.field} is now ${show(fieldValue(record, f.field))} (it was ${show(f.before)})`,
    )
    .join("; ");
  throw new GateError(
    "edited_since",
    `The record changed after this change was proposed: ${details}. Nothing was written. Ask the agent to try again if the change is still wanted.`,
  );
}

/**
 * Fields to find a created record by: the first few with text values. CRMs search dates by
 * their own formats, and too many fields would miss a record someone has edited since.
 */
function searchableFields(fields: Record<string, FieldValue>): Record<string, FieldValue> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => typeof value === "string" && !/^\d{4}-\d{2}-\d{2}/.test(value))
      .slice(0, 3),
  );
}

function fieldValue(record: CrmRecord, field: string): FieldValue {
  return Object.hasOwn(record.fields, field) ? (record.fields[field] ?? null) : null;
}

function show(value: FieldValue): string {
  if (value === null || value === "") return "empty";
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function describeStatus(status: ChangeStatus): string {
  switch (status) {
    case "pending":
      return "waiting for approval";
    case "applying":
      return "being applied";
    case "applied":
      return "already applied";
    case "rejected":
      return "rejected";
    case "denied":
      return "blocked by the rules";
    case "failed":
      return "failed";
    case "undone":
      return "already undone";
  }
}

function changeResult(stored: StoredChange): ChangeResult {
  return {
    id: stored.id,
    status: stored.status,
    change: stored.change,
    recordId: stored.recordId,
    diff: stored.diff,
    decision: stored.decision,
    reasons: stored.reasons,
    error: stored.error,
  };
}

function requestResult(stored: StoredRequest, repeated: boolean): ProposeResult {
  return {
    requestId: stored.id,
    decision: stored.decision,
    reasons: stored.reasons,
    changes: stored.changes.map(changeResult),
    dryRun: false,
    repeated,
  };
}
