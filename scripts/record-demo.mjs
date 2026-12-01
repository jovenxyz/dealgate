#!/usr/bin/env node
// Records the README's demo GIF (docs/demo.gif) from demo/demo.tape. Needs Docker.
//
// It packs dealgate, builds a container with VHS, Node.js and the packed dealgate in it, and
// plays the tape there. So the GIF shows the package as people get it from npm, and looks the
// same whoever records it. See demo/README.md.

import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./run.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const demo = join(root, "demo");
const build = join(demo, ".build");
const image = "dealgate-demo";

try {
  rmSync(build, { recursive: true, force: true });
  mkdirSync(build);
  run("pnpm", ["pack", "--pack-destination", build], { cwd: root });
  const tarball = readdirSync(build).find((name) => name.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("pnpm pack didn't make a tarball.");
  renameSync(join(build, tarball), join(build, "dealgate.tgz"));
  console.log(`Packed ${tarball}.`);

  console.log("Building the recording container (slow the first time)...");
  run("docker", ["build", "--tag", image, demo], { stdio: "inherit" });

  console.log("Recording...");
  run(
    "docker",
    [
      "run",
      "--rm",
      "--mount",
      `type=bind,source=${demo},target=/demo,readonly`,
      "--mount",
      `type=bind,source=${join(root, "docs")},target=/out`,
      image,
      "/demo/demo.tape",
    ],
    { stdio: "inherit" },
  );
  console.log("Recorded docs/demo.gif.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(build, { recursive: true, force: true });
}
