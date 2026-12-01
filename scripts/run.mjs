// Shared by the scripts in this folder.

import { execFileSync, execSync } from "node:child_process";

/**
 * Runs a command and returns what it printed. If it fails, the error says which command and
 * includes its output. pnpm and npm are .cmd files on Windows, which Node only runs through a
 * shell, so those go through one there.
 */
export function run(command, args, options = {}) {
  const settings = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options };
  try {
    if (process.platform === "win32" && (command === "pnpm" || command === "npm")) {
      const quoted = args.map((arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg}"` : arg));
      return execSync([command, ...quoted].join(" "), settings);
    }
    return execFileSync(command, args, settings);
  } catch (error) {
    const output = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    throw new Error(`"${command} ${args.join(" ")}" failed.\n${output}`);
  }
}
