import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Connector } from "../crm/connector.js";
import { DemoConnector } from "../crm/demo.js";
import { Gate } from "../gate/gate.js";
import { loadPolicy, PolicyError } from "../policy/load.js";
import type { Policy } from "../policy/schema.js";
import { databasePathFor, Store, type StoreOptions } from "../store/store.js";

/** A problem the CLI reports to the person as-is, with no stack trace. */
export class CliError extends Error {
  override readonly name = "CliError";
}

export interface CliPaths {
  /** The project folder. */
  dir: string;
  /** The rules file. */
  rules: string;
  /** dealgate's database. */
  db: string;
  /** The folder paths are shown relative to. */
  cwd: string;
}

export function resolvePaths(
  options: { dir?: string; rules?: string; db?: string },
  cwd: string,
): CliPaths {
  const dir = resolve(cwd, options.dir ?? ".");
  return {
    dir,
    rules: resolve(cwd, options.rules ?? join(dir, "dealgate.yaml")),
    db: resolve(cwd, options.db ?? databasePathFor(dir)),
    cwd,
  };
}

/** A path for messages: relative to where the person ran the command, when that's shorter. */
export function display(path: string, cwd: string): string {
  const rel = relative(cwd, path);
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? path : rel;
}

/** Where the demo CRM lives: next to dealgate's database. */
export function demoCrmPath(paths: CliPaths): string {
  return join(dirname(paths.db), "demo-crm.db");
}

/** Loads the rules file. Errors name it the way the person typed it, not by its full path. */
export async function readPolicy(paths: CliPaths): Promise<Policy> {
  try {
    return await loadPolicy(paths.rules);
  } catch (error) {
    if (error instanceof PolicyError) {
      throw new PolicyError(display(paths.rules, paths.cwd), error.problems);
    }
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new CliError(
        `There's no rules file at ${display(paths.rules, paths.cwd)}. Run "dealgate init" to create one.`,
      );
    }
    throw error;
  }
}

/**
 * Opens dealgate's database, which must already exist. That way a command run in the wrong
 * folder says so, instead of quietly creating an empty database there.
 */
export function openStore(paths: CliPaths, now?: () => Date): Store {
  if (!existsSync(paths.db)) {
    throw new CliError(
      `There's no dealgate data at ${display(paths.db, paths.cwd)}. Run "dealgate init" first, or use --dir to point at your project.`,
    );
  }
  return createStore(paths, now);
}

/**
 * Opens dealgate's database, creating it if needed. In the default `.dealgate/` folder, the
 * folder gets its own `.gitignore`.
 */
export function createStore(paths: CliPaths, now?: () => Date): Store {
  const options: StoreOptions = now === undefined ? {} : { now };
  return paths.db === databasePathFor(paths.dir)
    ? Store.openInProject(paths.dir, options)
    : Store.open(paths.db, options);
}

export interface GateContext {
  policy: Policy;
  store: Store;
  gate: Gate;
  /** False when dealgate can't reach the CRM the rules file names yet. */
  hasCrm: boolean;
  close(): void;
}

/** Opens everything approve, reject and undo need. Call `close()` when done. */
export async function openGate(paths: CliPaths, now?: () => Date): Promise<GateContext> {
  const policy = await readPolicy(paths);
  const store = openStore(paths, now);

  let demo: DemoConnector | undefined;
  try {
    demo = policy.crm === "demo" ? DemoConnector.open(demoCrmPath(paths)) : undefined;
  } catch (error) {
    store.close();
    throw error;
  }

  const connector: Connector = demo ?? unavailableConnector(policy.crm);
  return {
    policy,
    store,
    gate: new Gate({ policy, connector, store }),
    hasCrm: demo !== undefined,
    close() {
      demo?.close();
      store.close();
    },
  };
}

export function noConnectorMessage(crm: string): string {
  return `dealgate can't connect to ${crm === "hubspot" ? "HubSpot" : crm} yet; that connector is coming in a later version. To try dealgate now, run "dealgate init --demo" in a new folder.`;
}

/** Stands in for a CRM dealgate can't reach yet. Commands check `hasCrm` before using it. */
function unavailableConnector(crm: string): Connector {
  const fail = async (): Promise<never> => {
    throw new CliError(noConnectorMessage(crm));
  };
  return { crm, get: fail, search: fail, create: fail, update: fail, delete: fail };
}
