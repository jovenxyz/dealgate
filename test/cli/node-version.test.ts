import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { minimumNode, nodeVersionProblem } from "../../src/cli/node-version.js";

describe("nodeVersionProblem", () => {
  it.each(["22.13.0", "22.21.1", "23.0.0", "24.11.1", "v22.13.0"])(
    "accepts Node.js %s",
    (version) => {
      expect(nodeVersionProblem(version)).toBeUndefined();
    },
  );

  it.each(["22.12.0", "22.5.1", "20.18.0", "18.20.4"])("refuses Node.js %s", (version) => {
    expect(nodeVersionProblem(version)).toBe(
      `dealgate needs Node.js 22.13 or newer, but this is Node.js ${version}. Install a newer Node.js and try again.`,
    );
  });

  it("refuses a version it can't read", () => {
    expect(nodeVersionProblem("unknown")).toMatch(/needs Node\.js 22\.13 or newer/);
  });

  it("accepts the Node.js running the tests", () => {
    expect(nodeVersionProblem(process.versions.node)).toBeUndefined();
  });

  it("matches engines in package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    expect(pkg.engines.node).toBe(`>=${minimumNode.major}.${minimumNode.minor}`);
  });
});
