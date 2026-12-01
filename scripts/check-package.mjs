#!/usr/bin/env node
// Checks the npm package the way someone would use it. It packs dealgate like `pnpm publish`
// does, installs the tarball into an empty folder, checks which files are inside, then runs
// the installed copy: the library, the `dealgate` command, and a held change approved and
// undone through the MCP server. CI runs it; run `pnpm check:package` before publishing.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./run.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "dealgate-package-"));

/** Files the package must have, and files it must never have. */
const required = [
  "package.json",
  "README.md",
  "LICENSE",
  "CHANGELOG.md",
  "dist/index.js",
  "dist/index.d.ts",
  pkg.bin.dealgate,
];
const forbidden = [
  /\.map$/,
  /^(src|test|docs|demo|scripts|\.github|\.claude|\.dealgate)\//,
  /CLAUDE/,
  /\.test\./,
  /(^|\/)\.env/,
  /\.(db|sqlite|tgz)$/,
];

function filesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function ok(message) {
  console.log(`ok  ${message}`);
}

try {
  // 1. Pack, exactly as publishing would (this runs the "prepack" build).
  run("pnpm", ["pack", "--pack-destination", work], { cwd: root });
  const tarball = readdirSync(work).find((name) => name.endsWith(".tgz"));
  check(tarball !== undefined, "pnpm pack didn't make a tarball.");
  ok(`packed ${tarball}`);

  // 2. Install it into an empty project, as a user would.
  const app = join(work, "app");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), '{ "name": "app", "private": true }\n');
  run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock", join(work, tarball)], {
    cwd: app,
  });
  const installed = join(app, "node_modules", "dealgate");
  ok("installed it with npm");

  // 3. What's inside.
  const files = filesIn(installed);
  const missing = required.filter((file) => !files.includes(file));
  check(missing.length === 0, `The package is missing: ${missing.join(", ")}`);
  const unwanted = files.filter((file) => forbidden.some((pattern) => pattern.test(file)));
  check(unwanted.length === 0, `The package shouldn't contain: ${unwanted.join(", ")}`);
  const installedPkg = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  check(installedPkg.version === pkg.version, "The installed version doesn't match package.json.");
  ok(`${files.length} files, none of them source, tests, docs or local data`);

  // 4. The library.
  const exports = ["Gate", "Store", "parsePolicy", "HubSpotConnector", "createMcpServer"];
  run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const dealgate = await import("dealgate");
       const missing = ${JSON.stringify(exports)}.filter((name) => typeof dealgate[name] !== "function");
       if (missing.length > 0) throw new Error("Missing exports: " + missing.join(", "));`,
    ],
    { cwd: app },
  );
  ok(`import { ${exports.join(", ")} } from "dealgate"`);

  // 5. The command, through the link npm made for it.
  const version = run("npm", ["exec", "--", "dealgate", "--version"], { cwd: app }).trim();
  check(version === pkg.version, `dealgate --version printed "${version}".`);
  ok(`dealgate --version prints ${version}`);

  // 6. A held change, approved and undone, in a demo project.
  const bin = join(installed, pkg.bin.dealgate);
  const project = join(work, "project");
  const dealgate = (...args) => run(process.execPath, [bin, ...args, "--dir", project]);
  dealgate("init", "--demo");
  dealgate("check");
  const reply = run(
    process.execPath,
    [join(root, "demo", "agent.mjs"), "deals/302", "amount=18500"],
    {
      cwd: project,
      env: { ...process.env, DEALGATE_BIN: bin },
    },
  );
  check(
    reply.includes("waiting for a person to approve it"),
    `The agent's change wasn't held:\n${reply}`,
  );
  const pending = JSON.parse(dealgate("pending", "--json"));
  check(pending.length === 1, `Expected one held change, found ${pending.length}.`);
  const id = String(pending[0].id);
  dealgate("approve", id, "--as", "package-check");
  dealgate("undo", id, "--as", "package-check");
  const events = JSON.parse(dealgate("log", "--json")).map((entry) => entry.event);
  check(events.includes("undone"), `The audit log has no undo: ${events.join(", ")}`);
  ok("an agent's change was held over MCP, approved and undone");

  console.log(`\nThe package dealgate@${pkg.version} is ready to publish.`);
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
