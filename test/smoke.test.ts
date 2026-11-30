import { describe, expect, it } from "vitest";

// Checks that TypeScript, ES modules and the test runner are wired up correctly.
describe("package entry point", () => {
  // Loading every module for the first time can be slow on a cold start, so this test gets
  // more time than the default. It checks that the package loads, not how fast.
  it("loads", { timeout: 20_000 }, async () => {
    const dealgate = await import("../src/index.js");
    expect(dealgate.Gate).toBeTypeOf("function");
    expect(dealgate.parsePolicy).toBeTypeOf("function");
  });
});
