import type { Change } from "./change.js";
import type { Decision } from "./policy/evaluate.js";
import type { ChangeStatus } from "./store/store.js";

// Plain-language wording shared by the CLI (for people) and the MCP server (for agents).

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

/** "allowed", "needs approval", "blocked". */
export function describeDecision(decision: Decision): string {
  switch (decision) {
    case "allow":
      return "allowed";
    case "approve":
      return "needs approval";
    case "deny":
      return "blocked";
  }
}
