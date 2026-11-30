import type { Change, FieldValue } from "../change.js";
import type { AuditEntry, ChangeStatus } from "../store/store.js";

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

/** "update deals 301", "create contacts", "delete contacts 104". */
export function describeChange(change: Change, recordId: string | null): string {
  if (change.action === "create") {
    return recordId === null ? `create ${change.object}` : `create ${change.object} ${recordId}`;
  }
  return `${change.action} ${change.object} ${change.recordId}`;
}

export function describeStatus(status: ChangeStatus): string {
  switch (status) {
    case "pending":
      return "waiting for approval";
    case "applying":
      return "being applied";
    case "applied":
      return "applied";
    case "rejected":
      return "rejected";
    case "denied":
      return "blocked by the rules";
    case "failed":
      return "failed";
    case "undone":
      return "undone";
  }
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
      summary = text("recordId") === undefined ? "" : `record ${text("recordId")}`;
      break;
    case "failed":
      summary = text("error") ?? "";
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
