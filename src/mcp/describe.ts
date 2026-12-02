import type { ChangeResult, ProposeResult } from "../gate/gate.js";
import type { Policy, Rule } from "../policy/schema.js";
import type { StoredChange } from "../store/store.js";
import { describeChange, describeDecision, describeStatus } from "../text.js";

// Plain-language text for agents. Each tool result starts with one of these summaries, so the
// model can act on it without parsing the JSON that follows.

/** What the rules let the agent do, one object per line. */
export function describeRules(policy: Policy): string {
  const lines = [
    `CRM: ${policy.crm}. Anything not listed here is ${describeDecision(policy.default)}.`,
  ];

  const objects = Object.entries(policy.objects);
  if (objects.length === 0) {
    lines.push("No objects are listed, so you can't read or change anything.");
  }
  for (const [object, rules] of objects) {
    const hidden = rules.hidden ?? [];
    const parts = [`create ${describeDecision(rules.create ?? policy.default)}`];
    const update = rules.update;
    if (update === undefined) {
      parts.push(`update ${describeDecision(policy.default)}`);
    } else if (typeof update === "string") {
      const which = hidden.length > 0 ? "every field that isn't hidden" : "every field";
      parts.push(`update ${describeDecision(update)} for ${which}`);
    } else {
      if (update.allow?.length) parts.push(`update allowed for ${update.allow.join(", ")}`);
      if (update.approve?.length)
        parts.push(`update needs approval for ${update.approve.join(", ")}`);
      if (update.deny?.length) parts.push(`update blocked for ${update.deny.join(", ")}`);
      parts.push(`other fields ${describeDecision(policy.default)}`);
    }
    parts.push(`delete ${describeDecision(rules.delete ?? policy.default)}`);
    if (hidden.length > 0) {
      parts.push(`hidden from you, so you can't read, search by or change: ${hidden.join(", ")}`);
    }
    lines.push(`- ${object}: ${parts.join("; ")}.`);
  }

  if (policy.rules.length > 0) {
    lines.push(
      "Value rules, which apply when creating or updating and can only make a decision stricter:",
    );
    for (const [index, rule] of policy.rules.entries()) {
      lines.push(`- ${describeRule(rule, index)}`);
    }
  }

  const limit = policy.limits.maxChangesPerRequest;
  if (limit !== undefined) {
    lines.push(`A request with more than ${limit} changes needs approval as a whole.`);
  }
  if (objects.length > 0) {
    lines.push(`You can read: ${objects.map(([object]) => object).join(", ")}.`);
  }
  return lines.join("\n");
}

function describeRule(rule: Rule, index: number): string {
  const { object, field, greaterThan, lessThan, equals } = rule.when;
  const label = rule.name === undefined ? `Rule ${index + 1}` : `Rule "${rule.name}"`;
  const comparison =
    greaterThan !== undefined
      ? `is more than ${greaterThan}`
      : lessThan !== undefined
        ? `is less than ${lessThan}`
        : `equals ${JSON.stringify(equals)}`;
  const result = rule.decision === "deny" ? "is blocked" : "needs approval";
  return `${label}: if ${object}.${field} ${comparison}, the change ${result}.`;
}

/** The outcome of `propose_changes`: one line per change, with reasons and what to do next. */
export function describeProposal(result: ProposeResult): string {
  const lines: string[] = [];
  if (result.repeated) {
    lines.push("You sent this request ID before. This is the earlier result; nothing ran again.");
  }
  if (result.dryRun) {
    lines.push("Dry run: nothing was saved or written. This is what would happen:");
  }

  for (const change of result.changes) {
    const what = describeChange(change.change, change.recordId);
    const label = change.id === null ? what : `Change ${change.id} (${what})`;
    lines.push(`- ${label}: ${outcome(change, result.dryRun)}`);
    for (const reason of change.reasons) {
      if (reason.decision !== "allow") lines.push(`  Why: ${reason.message}`);
    }
    if (change.error !== null) lines.push(`  Error: ${change.error}`);
  }
  for (const reason of result.reasons) lines.push(reason.message);

  if (result.changes.some((change) => change.status === "pending")) {
    lines.push(
      "A person has to approve the held changes; you can't approve them yourself. Check on them later with get_change_status.",
    );
  }
  return lines.join("\n");
}

function outcome(change: ChangeResult, dryRun: boolean): string {
  if (dryRun || change.status === null) {
    switch (change.decision) {
      case "allow":
        return "would be applied.";
      case "approve":
        return "would wait for a person to approve it.";
      case "deny":
        return "would be blocked.";
    }
  }
  switch (change.status) {
    case "applied":
      return change.change.action === "create" && change.recordId !== null
        ? `applied. The new record's ID is ${change.recordId}.`
        : "applied.";
    case "pending":
      return "waiting for a person to approve it.";
    case "denied":
      return change.decision === "deny"
        ? "blocked by the rules."
        : "not run, because another change in this request is blocked.";
    default:
      return `${describeStatus(change.status)}.`;
  }
}

/** One line per change for `get_change_status`. */
export function describeStatuses(
  changes: readonly StoredChange[],
  missing: readonly number[],
): string {
  const lines = changes.map((change) => {
    const what = `Change ${change.id} (${describeChange(change.change, change.recordId)})`;
    switch (change.status) {
      case "pending":
        return `- ${what}: still waiting for a person to approve it.`;
      case "applied":
        return `- ${what}: applied${change.decidedBy === null ? "" : `, approved by ${change.decidedBy}`}.`;
      case "rejected":
        return `- ${what}: rejected${change.decidedBy === null ? "" : ` by ${change.decidedBy}`}. Nothing was written.`;
      case "failed":
        return `- ${what}: failed. ${change.error ?? ""}`.trimEnd();
      case "undone":
        return `- ${what}: applied, then undone by a person.`;
      default:
        return `- ${what}: ${describeStatus(change.status)}.`;
    }
  });
  for (const id of missing) lines.push(`- There is no change ${id}.`);
  return lines.join("\n");
}
