import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Connector } from "../crm/connector.js";
import { DemoConnector } from "../crm/demo.js";
import { HubSpotConnector } from "../crm/hubspot.js";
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

/** What the CLI needs from its surroundings to reach a CRM. */
export interface CrmAccess {
  /** Environment variables; `HUBSPOT_TOKEN` holds the HubSpot access token. */
  env: Readonly<Record<string, string | undefined>>;
  /** Defaults to Node's `fetch`. Tests pass a fake HubSpot. */
  fetch?: typeof fetch;
}

export interface OpenedCrm {
  /** Undefined when the CRM can't be reached; `problem` says why. */
  connector: Connector | undefined;
  problem: string | undefined;
  close(): void;
}

/** Opens the CRM the rules file names. Never throws for a missing token; it reports it. */
export function openCrm(policy: Policy, paths: CliPaths, access: CrmAccess): OpenedCrm {
  if (policy.crm === "demo") {
    const demo = DemoConnector.open(demoCrmPath(paths));
    return { connector: demo, problem: undefined, close: () => demo.close() };
  }

  const token = access.env.HUBSPOT_TOKEN?.trim();
  if (token === undefined || token === "") {
    return { connector: undefined, problem: missingTokenMessage, close: () => {} };
  }
  const hubspot = new HubSpotConnector({
    token,
    ...(access.fetch === undefined ? {} : { fetch: access.fetch }),
  });
  return { connector: hubspot, problem: undefined, close: () => {} };
}

export const missingTokenMessage =
  'dealgate needs a HubSpot access token to reach HubSpot. Set the HUBSPOT_TOKEN environment variable and try again; the README\'s "Connect HubSpot" section shows how to get a token.';

export interface GateContext {
  policy: Policy;
  store: Store;
  gate: Gate;
  /** Why the CRM can't be reached, or undefined when it can. */
  crmProblem: string | undefined;
  close(): void;
}

/** Opens everything approve, reject and undo need. Call `close()` when done. */
export async function openGate(
  paths: CliPaths,
  access: CrmAccess,
  now?: () => Date,
): Promise<GateContext> {
  const policy = await readPolicy(paths);
  const store = openStore(paths, now);

  let crm: OpenedCrm;
  try {
    crm = openCrm(policy, paths, access);
  } catch (error) {
    store.close();
    throw error;
  }

  const connector: Connector = crm.connector ?? unavailableConnector(policy.crm, crm.problem ?? "");
  return {
    policy,
    store,
    gate: new Gate({ policy, connector, store }),
    crmProblem: crm.problem,
    close() {
      crm.close();
      store.close();
    },
  };
}

/** Stands in for a CRM dealgate can't reach. Commands check `crmProblem` before using it. */
function unavailableConnector(crm: string, problem: string): Connector {
  const fail = async (): Promise<never> => {
    throw new CliError(problem);
  };
  return { crm, get: fail, search: fail, create: fail, update: fail, delete: fail };
}
