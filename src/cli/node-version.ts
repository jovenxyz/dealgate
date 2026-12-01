/**
 * The oldest Node.js dealgate runs on: 22.13 is the first 22.x release where `node:sqlite`
 * works without a command-line flag. `engines` in package.json says the same; a test keeps
 * the two in sync.
 */
export const minimumNode = { major: 22, minor: 13 } as const;

/**
 * Says what's wrong if this Node.js is too old for dealgate, or returns undefined.
 *
 * `bin.ts` checks this before loading anything else, so someone on an older Node.js gets a
 * plain message instead of a crash about a missing `node:sqlite` module.
 */
export function nodeVersionProblem(version: string): string | undefined {
  const [major = Number.NaN, minor = Number.NaN] = version
    .replace(/^v/, "")
    .split(".")
    .map((part) => Number.parseInt(part, 10));
  const { major: needMajor, minor: needMinor } = minimumNode;
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return undefined;
  return `dealgate needs Node.js ${needMajor}.${needMinor} or newer, but this is Node.js ${version}. Install a newer Node.js and try again.`;
}
