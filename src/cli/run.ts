import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { Command, CommanderError } from "commander";
import { CrmError } from "../crm/connector.js";
import { DemoConnector } from "../crm/demo.js";
import { GateError, type Resolution } from "../gate/gate.js";
import { createMcpServer } from "../mcp/server.js";
import { hiddenFields } from "../policy/hidden.js";
import { PolicyError } from "../policy/load.js";
import { StoreError } from "../store/store.js";
import {
  CliError,
  type CliPaths,
  type CrmAccess,
  createStore,
  demoCrmPath,
  display,
  missingTokenMessage,
  type OpenedCrm,
  openCrm,
  openGate,
  openStore,
  readPolicy,
  resolvePaths,
} from "./context.js";
import {
  describeChange,
  describeStatus,
  describeStuck,
  formatTime,
  showValue,
  summarizeAudit,
  table,
} from "./format.js";
import { rulesTemplate } from "./templates.js";

/** Where the CLI reads and writes. The real terminal in `bin.ts`; a recorder in tests. */
export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  /** The folder the command runs in. */
  cwd: string;
  /** The person running the command, for the audit log. `--as` overrides it. */
  username: string;
  /** The clock for timestamps. Tests pass a fixed one. */
  now?: () => Date;
  /** How `dealgate mcp` talks to the agent. Defaults to stdio; tests pass an in-memory link. */
  mcpTransport?: () => Transport;
  /** Environment variables, for `HUBSPOT_TOKEN`. Defaults to none; `bin.ts` passes the real ones. */
  env?: Readonly<Record<string, string | undefined>>;
  /** How to reach HubSpot. Defaults to Node's `fetch`; tests pass a fake HubSpot. */
  fetch?: typeof fetch;
}

const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** Runs one dealgate command and returns the exit code: 0 for success, 1 for any problem. */
export async function runCli(args: readonly string[], io: CliIo): Promise<number> {
  const cli = new Cli(io);
  try {
    await cli.program().parseAsync([...args], { from: "user" });
    return cli.exitCode;
  } catch (error) {
    // --help, --version and usage errors: commander has already printed what it needs to.
    if (error instanceof CommanderError) return error.exitCode;
    cli.fail(messageFor(error));
    return 1;
  }
}

function messageFor(error: unknown): string {
  if (
    error instanceof CliError ||
    error instanceof GateError ||
    error instanceof CrmError ||
    error instanceof StoreError ||
    error instanceof PolicyError
  ) {
    return error.message;
  }
  return `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
}

/** Change IDs on the command line: "42" → 42. */
function parseIds(values: readonly string[]): number[] {
  return values.map((value) => {
    if (!/^\d+$/.test(value) || Number(value) === 0) {
      throw new CliError(`"${value}" isn't a change ID. Change IDs are numbers, like 42.`);
    }
    return Number(value);
  });
}

function parseLimit(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) === 0) {
    throw new CliError(`--limit needs a whole number above 0, not "${value}".`);
  }
  return Number(value);
}

interface CommonOptions {
  dir?: string;
  rules?: string;
  db?: string;
  json?: boolean;
  as?: string;
}

class Cli {
  exitCode = 0;
  readonly #io: CliIo;

  constructor(io: CliIo) {
    this.#io = io;
  }

  print(text = ""): void {
    this.#io.stdout(`${text}\n`);
  }

  printJson(value: unknown): void {
    this.print(JSON.stringify(value, null, 2));
  }

  fail(message: string): void {
    this.#io.stderr(`${message}\n`);
    this.exitCode = 1;
  }

  program(): Command {
    // Accepted before or after the command name: "dealgate --dir x check" or "dealgate check --dir x".
    const pathOptions = (command: Command) =>
      command
        .option("--dir <path>", "project folder with dealgate.yaml (default: this folder)")
        .option("--rules <file>", "rules file (default: <dir>/dealgate.yaml)")
        .option("--db <file>", "dealgate's database (default: <dir>/.dealgate/dealgate.db)");

    const program = pathOptions(new Command("dealgate"))
      .description("Let AI agents work your CRM, safely.")
      .version(version)
      .showHelpAfterError('(run "dealgate --help" for usage)')
      .exitOverride()
      .configureOutput({
        writeOut: (text) => this.#io.stdout(text),
        writeErr: (text) => this.#io.stderr(text),
      });

    const json = ["--json", "print JSON, for scripts"] as const;
    const as = ["--as <name>", "your name for the audit log (default: your username)"] as const;
    const sub = (name: string) => pathOptions(program.command(name));

    sub("init")
      .description("create a dealgate.yaml rules file and the .dealgate folder")
      .option("--demo", "use the made-up demo CRM instead of HubSpot")
      .option("--force", "overwrite an existing dealgate.yaml")
      .option(...json)
      .action((_options, command: Command) => this.#init(command));

    sub("check")
      .description("check the rules file for mistakes")
      .option(...json)
      .action((_options, command: Command) => this.#check(command));

    sub("pending")
      .description("list changes waiting for approval")
      .option(...json)
      .action((_options, command: Command) => this.#pending(command));

    sub("show")
      .description("show one change: before and after, the reasons, and its history")
      .argument("<id>", "change ID")
      .option(...json)
      .action((id: string, _options, command: Command) => this.#show(id, command));

    sub("approve")
      .description("approve waiting changes and write them to the CRM")
      .argument("<ids...>", "change IDs")
      .option(...as)
      .option(...json)
      .action((ids: string[], _options, command: Command) => this.#approve(ids, command));

    sub("reject")
      .description("reject waiting changes; nothing is written to the CRM")
      .argument("<ids...>", "change IDs")
      .option("--note <text>", "why, for the audit log")
      .option(...as)
      .option(...json)
      .action((ids: string[], _options, command: Command) => this.#reject(ids, command));

    sub("undo")
      .description("roll back applied changes")
      .argument("<ids...>", "change IDs")
      .option(...as)
      .option(...json)
      .action((ids: string[], _options, command: Command) => this.#undo(ids, command));

    sub("resolve")
      .description("settle a change that may or may not have reached the CRM")
      .argument("<id>", "change ID")
      .option("--applied", "the CRM has the change")
      .option("--record <id>", "with --applied, for a create: the new record's ID")
      .option("--failed", "the CRM doesn't have the change")
      .option(...as)
      .option(...json)
      .action((id: string, _options, command: Command) => this.#resolve(id, command));

    sub("log")
      .description("show the audit log, oldest of the shown entries first")
      .option("--change <id>", "only entries for this change")
      .option("--limit <n>", "how many of the latest entries to show", "20")
      .option(...json)
      .action((_options, command: Command) => this.#log(command));

    sub("mcp")
      .description("run the MCP server that AI agents connect to (over stdio)")
      .option(
        "--agent <name>",
        "the agent's name for the audit log (default: the name its app reports)",
      )
      .action((_options, command: Command) => this.#mcp(command));

    return program;
  }

  #options(command: Command): { paths: CliPaths; options: CommonOptions } {
    const options = command.optsWithGlobals<CommonOptions>();
    return { paths: resolvePaths(options, this.#io.cwd), options };
  }

  #access(): CrmAccess {
    return {
      env: this.#io.env ?? {},
      ...(this.#io.fetch === undefined ? {} : { fetch: this.#io.fetch }),
    };
  }

  #actor(options: CommonOptions): string {
    const name = (options.as ?? this.#io.username).trim();
    if (name === "") throw new CliError("--as needs a name.");
    return name;
  }

  async #init(command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const { demo, force } = command.opts<{ demo?: boolean; force?: boolean }>();
    const crm = demo ? "demo" : "hubspot";
    const show = (path: string) => display(path, paths.cwd);

    if (existsSync(paths.rules) && !force) {
      throw new CliError(`${show(paths.rules)} already exists. Use --force to replace it.`);
    }
    mkdirSync(dirname(paths.rules), { recursive: true });
    writeFileSync(paths.rules, rulesTemplate(crm));

    createStore(paths, this.#io.now).close();
    if (demo) DemoConnector.open(demoCrmPath(paths)).close();

    if (options.json) {
      this.printJson({
        rules: paths.rules,
        database: paths.db,
        crm,
        ...(demo ? { demoCrm: demoCrmPath(paths) } : {}),
      });
      return;
    }
    this.print(`Created ${show(paths.rules)} (CRM: ${crm}).`);
    this.print(`Created ${show(paths.db)} for dealgate's local data.`);
    if (demo) {
      this.print(`Created a demo CRM with made-up companies, contacts and deals.`);
    }
    this.print();
    this.print(
      demo
        ? `Next: look through ${show(paths.rules)}, then run "dealgate check".`
        : `Next: edit ${show(paths.rules)} to fit your CRM, then run "dealgate check".`,
    );
  }

  async #check(command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const shown = display(paths.rules, paths.cwd);
    try {
      const policy = await readPolicy(paths);
      const objects = Object.keys(policy.objects);
      const hidden = objects.flatMap((object) =>
        hiddenFields(policy, object).map((field) => `${object}.${field}`),
      );
      const limit = policy.limits.maxChangesPerRequest;
      if (options.json) {
        this.printJson({
          valid: true,
          crm: policy.crm,
          default: policy.default,
          objects,
          hidden,
          rules: policy.rules.length,
          maxChangesPerRequest: limit ?? null,
        });
        return;
      }
      this.print(`${shown} is valid.`);
      this.print(`  CRM           ${policy.crm}`);
      this.print(`  Default       ${policy.default}`);
      this.print(`  Objects       ${objects.length > 0 ? objects.join(", ") : "(none)"}`);
      this.print(`  Hidden        ${hidden.length > 0 ? hidden.join(", ") : "(none)"}`);
      this.print(`  Rules         ${policy.rules.length}`);
      this.print(`  Change limit  ${limit === undefined ? "none" : `${limit} per request`}`);
      if (policy.crm === "hubspot" && !this.#access().env.HUBSPOT_TOKEN?.trim()) {
        this.print();
        this.print(`Note: ${missingTokenMessage}`);
      }
    } catch (error) {
      if (!(error instanceof PolicyError)) throw error;
      if (options.json) {
        this.printJson({ valid: false, problems: error.problems });
        this.exitCode = 1;
        return;
      }
      this.fail(error.message);
    }
  }

  async #pending(command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const store = openStore(paths, this.#io.now);
    try {
      const changes = store.listChanges({ status: "pending", limit: Number.MAX_SAFE_INTEGER });
      const stuck = store
        .listChanges({ status: ["applying", "failed"], limit: Number.MAX_SAFE_INTEGER })
        .filter((change) => store.isStuck(change));
      const agents = new Map<string, string>();
      const agentOf = (requestId: string) => {
        let agent = agents.get(requestId);
        if (agent === undefined) {
          agent = store.getRequest(requestId)?.agent ?? "?";
          agents.set(requestId, agent);
        }
        return agent;
      };

      if (stuck.length > 0) {
        // On stderr, so --json output stays a list of the changes waiting for approval.
        const rows = stuck.map((change) => [
          String(change.id),
          agentOf(change.requestId),
          describeChange(change.change, change.recordId),
          formatTime(change.updatedAt),
          change.status === "applying"
            ? "dealgate stopped partway"
            : "no clear answer from the CRM",
        ]);
        this.#io.stderr(
          [
            "dealgate doesn't know whether these changes reached the CRM:",
            table(["ID", "Agent", "Change", "Since", "What happened"], rows, "  "),
            'Run "dealgate resolve <id>" to check the CRM and settle each one.\n\n',
          ].join("\n"),
        );
      }

      if (options.json) {
        this.printJson(changes.map((change) => ({ ...change, agent: agentOf(change.requestId) })));
        return;
      }
      if (changes.length === 0) {
        this.print("Nothing is waiting for approval.");
        return;
      }
      this.print(
        table(
          ["ID", "Agent", "Change", "Fields", "Waiting since"],
          changes.map((change) => [
            String(change.id),
            agentOf(change.requestId),
            describeChange(change.change, change.recordId),
            change.diff.map((f) => f.field).join(", ") || "-",
            formatTime(change.createdAt),
          ]),
        ),
      );
      this.print();
      this.print(
        `Run "dealgate show <id>" for details, then "dealgate approve <id>" or "dealgate reject <id>".`,
      );
    } finally {
      store.close();
    }
  }

  async #show(idText: string, command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const [id] = parseIds([idText]);
    const store = openStore(paths, this.#io.now);
    try {
      const change = id === undefined ? undefined : store.getChange(id);
      if (change === undefined) throw new CliError(`There is no change ${idText}.`);
      const request = store.getRequest(change.requestId);
      const history = store.listAudit({ changeId: change.id, limit: Number.MAX_SAFE_INTEGER });

      if (options.json) {
        this.printJson({
          ...change,
          agent: request?.agent ?? null,
          requestReasons: request?.reasons ?? [],
          history,
        });
        return;
      }

      this.print(`Change ${change.id}: ${describeStatus(change.status)}`);
      this.print(`  Agent     ${request?.agent ?? "?"}`);
      this.print(`  Change    ${describeChange(change.change, change.recordId)}`);
      this.print(`  Proposed  ${formatTime(change.createdAt)}`);
      if (change.decidedBy !== null) this.print(`  Decided   by ${change.decidedBy}`);
      if (change.error !== null) this.print(`  Error     ${change.error}`);

      this.print();
      if (change.diff.length === 0) {
        this.print("  No fields change.");
      } else {
        this.print(
          table(
            ["Field", "Before", "After"],
            change.diff.map((f) => [f.field, showValue(f.before), showValue(f.after)]),
            "  ",
          ),
        );
      }

      const reasons = [
        ...change.reasons.filter((r) => r.decision !== "allow"),
        ...(request?.reasons ?? []),
      ];
      this.print();
      this.print("Why:");
      if (reasons.length === 0) {
        this.print("  The rules allow this change.");
      } else {
        for (const reason of reasons) this.print(`  - ${reason.message}`);
      }

      this.print();
      this.print("History:");
      this.print(
        table(
          ["When", "Event", "By"],
          history.map((entry) => [formatTime(entry.at), entry.event, entry.actor]),
          "  ",
        ),
      );
    } finally {
      store.close();
    }
  }

  async #approve(idTexts: readonly string[], command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const ids = parseIds(idTexts);
    const actor = this.#actor(options);
    const context = await openGate(paths, this.#access(), this.#io.now);
    try {
      if (context.crmProblem !== undefined) throw new CliError(context.crmProblem);

      const results: unknown[] = [];
      for (const id of ids) {
        try {
          const result = await context.gate.approve(id, actor);
          results.push({ id, ok: result.status === "applied", result });
          if (result.status === "applied") {
            if (!options.json) {
              this.print(
                `Change ${id} approved by ${actor} and applied: ${describeChange(result.change, result.recordId)}.`,
              );
            }
          } else {
            this.exitCode = 1;
            if (!options.json) {
              const change = context.store.getChange(id);
              this.fail(
                change !== undefined && context.store.isStuck(change)
                  ? `Change ${id} was approved by ${actor}, but may not have been applied: ${result.error}\nRun "dealgate resolve ${id}" to check the CRM and settle it.`
                  : `Change ${id} was approved by ${actor}, but not applied: ${result.error}`,
              );
            }
          }
        } catch (error) {
          if (!(error instanceof GateError)) throw error;
          results.push({ id, ok: false, error: error.message });
          this.exitCode = 1;
          if (!options.json) this.fail(error.message);
        }
      }
      if (options.json) this.printJson(results);
    } finally {
      context.close();
    }
  }

  async #reject(idTexts: readonly string[], command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const ids = parseIds(idTexts);
    const actor = this.#actor(options);
    const { note } = command.opts<{ note?: string }>();
    const context = await openGate(paths, this.#access(), this.#io.now);
    try {
      const results: unknown[] = [];
      for (const id of ids) {
        try {
          const result = context.gate.reject(id, actor, note);
          results.push({ id, ok: true, result });
          if (!options.json) this.print(`Change ${id} rejected by ${actor}. Nothing was written.`);
        } catch (error) {
          if (!(error instanceof GateError)) throw error;
          results.push({ id, ok: false, error: error.message });
          this.exitCode = 1;
          if (!options.json) this.fail(error.message);
        }
      }
      if (options.json) this.printJson(results);
    } finally {
      context.close();
    }
  }

  async #undo(idTexts: readonly string[], command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const ids = parseIds(idTexts);
    const actor = this.#actor(options);
    const context = await openGate(paths, this.#access(), this.#io.now);
    try {
      if (context.crmProblem !== undefined) throw new CliError(context.crmProblem);

      const results: unknown[] = [];
      for (const id of ids) {
        try {
          const result = await context.gate.undo(id, actor);
          results.push({ id, ok: true, result });
          if (options.json) continue;

          const object = context.store.getChange(id)?.change.object ?? "record";
          this.print(`Change ${id} undone by ${actor}.`);
          for (const f of result.restored) {
            this.print(`  ${object}.${f.field}: ${showValue(f.before)} -> ${showValue(f.after)}`);
          }
          for (const f of result.skipped) {
            this.print(
              `  Left alone ${object}.${f.field}: it's now ${showValue(f.current)}, not ${showValue(f.expected)}, so someone changed it after dealgate did.`,
            );
          }
          if (result.deletedRecordId !== undefined) {
            this.print(
              `  Deleted ${object} ${result.deletedRecordId}, which dealgate had created.`,
            );
          }
          if (result.recreatedRecordId !== undefined) {
            this.print(
              `  Re-created the deleted ${object} record. The CRM gave it a new ID: ${result.recreatedRecordId}.`,
            );
          }
        } catch (error) {
          if (!(error instanceof GateError || error instanceof CrmError)) throw error;
          results.push({ id, ok: false, error: error.message });
          this.exitCode = 1;
          if (!options.json) this.fail(error.message);
        }
      }
      if (options.json) this.printJson(results);
    } finally {
      context.close();
    }
  }

  async #resolve(idText: string, command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const id = parseIds([idText])[0] as number;
    const actor = this.#actor(options);
    const { applied, failed, record } = command.opts<{
      applied?: boolean;
      failed?: boolean;
      record?: string;
    }>();
    if (applied && failed) throw new CliError("Use --applied or --failed, not both.");
    if (record !== undefined && !applied) throw new CliError("--record only goes with --applied.");

    const context = await openGate(paths, this.#access(), this.#io.now);
    try {
      // Marking a change failed doesn't touch the CRM; everything else reads it.
      if (!failed && context.crmProblem !== undefined) throw new CliError(context.crmProblem);

      if (!applied && !failed) {
        const check = await context.gate.inspectStuck(id);
        if (options.json) this.printJson(check);
        else this.print(describeStuck(check));
        return;
      }

      const resolution: Resolution = failed
        ? { outcome: "failed" }
        : { outcome: "applied", ...(record === undefined ? {} : { recordId: record }) };
      const result = await context.gate.resolve(id, actor, resolution);
      if (options.json) {
        this.printJson(result);
        return;
      }
      this.print(
        `Change ${id} marked ${resolution.outcome} by ${actor}: ${describeChange(result.change, result.recordId)}.`,
      );
      if (applied) this.print(`Run "dealgate undo ${id}" if you want to roll it back.`);
    } finally {
      context.close();
    }
  }

  async #mcp(command: Command): Promise<void> {
    const { paths } = this.#options(command);
    const agent = command.opts<{ agent?: string }>().agent?.trim();
    if (agent === "") throw new CliError("--agent needs a name.");

    // Check everything up front, so a problem shows here rather than as failing tool calls.
    const policy = await readPolicy(paths);
    const store = openStore(paths, this.#io.now);
    let crm: OpenedCrm | undefined;
    try {
      crm = openCrm(policy, paths, this.#access());
      const { connector } = crm;
      if (connector === undefined)
        throw new CliError(crm.problem ?? "dealgate can't reach the CRM.");
      const server = createMcpServer({
        readPolicy: () => readPolicy(paths),
        store,
        connector,
        version,
        ...(agent === undefined ? {} : { agent }),
      });
      const closed = new Promise<void>((resolve) => {
        server.server.onclose = () => resolve();
      });

      let transport = this.#io.mcpTransport?.();
      if (transport === undefined) {
        transport = new StdioServerTransport();
        // The stdio transport doesn't notice when the agent's app goes away, so close then.
        process.stdin.once("end", () => void server.close());
      }
      await server.connect(transport);

      // stdout carries the MCP messages, so status goes to stderr.
      this.#io.stderr(
        `dealgate MCP server is running for ${paths.dir} (CRM: ${policy.crm}). Waiting for an agent.\n`,
      );
      await closed;
    } finally {
      crm?.close();
      store.close();
    }
  }

  async #log(command: Command): Promise<void> {
    const { paths, options } = this.#options(command);
    const local = command.opts<{ change?: string; limit: string }>();
    const changeId = local.change === undefined ? undefined : parseIds([local.change])[0];
    const limit = parseLimit(local.limit);

    const store = openStore(paths, this.#io.now);
    try {
      const entries = store
        .listAudit({ ...(changeId === undefined ? {} : { changeId }), newestFirst: true, limit })
        .reverse();

      if (options.json) {
        this.printJson(entries);
        return;
      }
      if (entries.length === 0) {
        this.print(
          changeId === undefined ? "The audit log is empty." : `No entries for change ${changeId}.`,
        );
        return;
      }
      this.print(
        table(
          ["When", "Event", "By", "Change", "Details"],
          entries.map((entry) => [
            formatTime(entry.at),
            entry.event,
            entry.actor,
            entry.changeId === null ? "-" : String(entry.changeId),
            summarizeAudit(entry),
          ]),
        ),
      );
    } finally {
      store.close();
    }
  }
}
