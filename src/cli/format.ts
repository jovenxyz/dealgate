import type { FieldValue } from "../change.js";
import type { StuckCheck } from "../gate/gate.js";
import type { AuditEntry } from "../store/store.js";
import { describeChange } from "../text.js";

export { describeChange, describeStatus } from "../text.js";

/** "2026-12-01T09:00:01.000Z" → "2026-12-01 09:00 UTC". */
export function formatTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** A field value for display: empty values say so, and long ones are shortened. */
export function showValue(value: FieldValue | undefined): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  const text = String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** A short summary of an audit entry's details for the log table. */
export function summarizeAudit(entry: AuditEntry): string {
  const details = entry.details;
  const text = (key: string) => {
    const value = details[key];
    return typeof value === "string" ? value : undefined;
  };
  const count = (key: string) => {
    const value = details[key];
    return Array.isArray(value) ? value.length : 0;
  };

  let summary = "";
  switch (entry.event) {
    case "proposed": {
      const decision = text("decision");
      summary =
        decision === "allow"
          ? "allowed"
          : decision === "approve"
            ? "needs approval"
            : decision === "deny"
              ? "blocked"
              : "";
      break;
    }
    case "applied":
      summary = [
        details.resolved === true ? "resolved by hand" : "",
        text("recordId") === undefined ? "" : `record ${text("recordId")}`,
      ]
        .filter((part) => part !== "")
        .join(", ");
      break;
    case "failed":
      summary = details.resolved === true ? "resolved by hand" : (text("error") ?? "");
      break;
    case "rejected":
      summary = text("note") === undefined ? "" : `note: ${text("note")}`;
      break;
    case "undone":
      summary = `restored ${count("restored")}, left alone ${count("skipped")}`;
      break;
    case "approved":
      break;
  }
  return summary.length > 80 ? `${summary.slice(0, 77)}...` : summary;
}

/** What the CRM says about a stuck change, and the commands that settle it. */
export function describeStuck(check: StuckCheck): string {
  const lines = [
    `dealgate doesn't know whether change ${check.changeId} reached the CRM: ${describeChange(check.change, null)}.`,
    "",
  ];
  if (check.fields.length > 0) {
    const rows = check.fields.map((f) => [
      f.field,
      showValue(f.before),
      showValue(f.after),
      showValue(f.current),
    ]);
    lines.push(table(["Field", "Before", "Asked for", "Now"], rows, "  "), "");
  }
  lines.push(stuckFinding(check), "");

  const command = `dealgate resolve ${check.changeId}`;
  if (check.started) {
    const record = check.change.action === "create" ? " --record <record ID>" : "";
    lines.push(`If the CRM has the change:  ${command} --applied${record}`);
    lines.push(`If it doesn't:              ${command} --failed`);
  } else {
    lines.push(`To settle it:  ${command} --failed`);
  }
  return lines.join("\n");
}

function stuckFinding(check: StuckCheck): string {
  const { change, looksApplied } = check;
  if (!check.started) return "dealgate stopped before it started writing, so nothing was changed.";

  switch (change.action) {
    case "create": {
      const same = check.matchedOn.join(", ");
      if (same === "") return `Look in the CRM for the new ${change.object} record.`;
      return check.similarRecordIds.length === 0
        ? `dealgate found no ${change.object} record with the same ${same}. The search can miss some, so check the CRM too.`
        : `Records in ${change.object} with the same ${same}: ${check.similarRecordIds.join(", ")}. Check in the CRM whether one of them is new.`;
    }
    case "delete":
      return looksApplied === "yes"
        ? "The record is gone from the CRM, so the delete looks applied."
        : "The record is still in the CRM, so the delete doesn't look applied.";
    case "update":
      if (looksApplied === "yes") return "The CRM has the new values, so the change looks applied.";
      if (looksApplied === "no") {
        return "The CRM still has the old values, so the change doesn't look applied.";
      }
      return check.fields.length === 0
        ? "The record no longer exists in the CRM."
        : "The CRM's values don't match the change or what was there before, so someone may have edited the record since. Its history in the CRM can tell.";
  }
}

/** Lines up columns with two spaces between them. */
export function table(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  indent = "",
): string {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const line = (cells: readonly string[]) =>
    (indent + cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ")).trimEnd();
  return [line(header), ...rows.map(line)].join("\n");
}
