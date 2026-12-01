#!/usr/bin/env node
import { userInfo } from "node:os";
import { nodeVersionProblem } from "./node-version.js";

function currentUsername(): string {
  try {
    const { username } = userInfo();
    if (username !== "") return username;
  } catch {
    // Some systems have no user database entry; fall back to the environment.
  }
  return process.env.USER ?? process.env.USERNAME ?? "unknown";
}

const problem = nodeVersionProblem(process.versions.node);
if (problem === undefined) {
  // Loaded only after the version check, so an old Node.js gets the message above, not a crash.
  const { runCli } = await import("./run.js");
  process.exitCode = await runCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    username: currentUsername(),
    env: process.env,
  });
} else {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
