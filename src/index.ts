// Public entry point for dealgate.
export type { Change, FieldValue } from "./change.js";
export * from "./crm/index.js";
export { type Diff, diffChange, type FieldChange, sameValue } from "./diff.js";
export * from "./gate/index.js";
export * from "./mcp/index.js";
export * from "./policy/index.js";
export * from "./store/index.js";
