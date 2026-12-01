import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Each check runs in a fresh Node process, because Node only prints the warning the first time
// node:sqlite is loaded in a process. Node runs the TypeScript file directly (type stripping).
const helper = JSON.stringify(new URL("../../src/store/sqlite.ts", import.meta.url).href);

function runNode(code: string) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
}

const experimentalWarning = /SQLite is an experimental feature/;

// Each test starts a Node process, which can take a few seconds when the whole suite runs at once.
describe("loadSqlite", { timeout: 20_000 }, () => {
  it.runIf(process.versions.node.startsWith("22."))(
    "is needed: loading node:sqlite directly prints the warning on Node 22",
    () => {
      const result = runNode(`await import("node:sqlite");`);
      expect(result.stderr).toMatch(experimentalWarning);
    },
  );

  it("loads node:sqlite without the experimental warning", () => {
    const result = runNode(`
      const { loadSqlite } = await import(${helper});
      const { DatabaseSync } = loadSqlite();
      const db = new DatabaseSync(":memory:");
      console.log(db.prepare("SELECT 1 + 1 AS two").get().two);
      db.close();
    `);
    expect(result.stdout.trim()).toBe("2");
    expect(result.stderr).not.toMatch(experimentalWarning);
  });

  it("still lets other warnings through", () => {
    const result = runNode(`
      const { loadSqlite } = await import(${helper});
      loadSqlite();
      process.emitWarning("something else went wrong");
    `);
    expect(result.stderr).toMatch(/something else went wrong/);
  });
});
