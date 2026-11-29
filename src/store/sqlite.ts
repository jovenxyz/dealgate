import { createRequire } from "node:module";

type Sqlite = typeof import("node:sqlite");

let loaded: Sqlite | undefined;

/**
 * Loads Node's built-in SQLite module.
 *
 * Node 22 marks `node:sqlite` as experimental and prints a warning the first time it's
 * loaded. That warning would show up every time someone runs dealgate, so this hides that
 * one warning, only while the module loads, and lets every other warning through.
 */
export function loadSqlite(): Sqlite {
  if (loaded !== undefined) return loaded;

  const require = createRequire(import.meta.url);
  const emitWarning = process.emitWarning;
  process.emitWarning = function (this: unknown, warning: string | Error, ...rest: unknown[]) {
    const message = typeof warning === "string" ? warning : warning.message;
    if (message.startsWith("SQLite is an experimental feature")) return;
    return (emitWarning as (...args: unknown[]) => void).call(this, warning, ...rest);
  } as typeof process.emitWarning;

  try {
    loaded = require("node:sqlite") as Sqlite;
  } finally {
    process.emitWarning = emitWarning;
  }
  return loaded;
}
