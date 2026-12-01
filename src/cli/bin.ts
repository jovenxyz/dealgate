#!/usr/bin/env node
import { userInfo } from "node:os";
import { runCli } from "./run.js";

function currentUsername(): string {
  try {
    const { username } = userInfo();
    if (username !== "") return username;
  } catch {
    // Some systems have no user database entry; fall back to the environment.
  }
  return process.env.USER ?? process.env.USERNAME ?? "unknown";
}

process.exitCode = await runCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  username: currentUsername(),
  env: process.env,
});
