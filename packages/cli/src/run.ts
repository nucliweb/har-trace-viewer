// The program: the arguments in, the exit code out. Everything it touches from outside comes in
// as `io`, so that it runs the same in a process of its own and in a test.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  parseArgs,
  printUsage,
  HELP,
  validateArgs,
  listPagesReport,
  outputTarget,
  buildReport,
  reportJson,
  reportFindings,
  reportText,
  writeHtmlReport,
  checkOptions,
} from "./cli";
import { runChecks } from "./budget";
import { runCompletionCommand } from "./completion";
import { splitCommand } from "./command";
import { createDebug } from "./debug";
import { say, warn } from "./io";
import type { Context, Io } from "./io";
import { adoptMisnamedHars } from "./recording";
import { formatCheckResult } from "./check-format";
import {
  maskReportHosts,
  parseRedactArgs,
  REDACT_HELP,
  REDACT_USAGE,
  runRedactCommand,
} from "./redact";
import type { RedactArgs } from "./redact";
import type { Args } from "./cli";

/** The exit code of a run that ended in a usage or input error. */
const USAGE_ERROR = 1;
/** The exit code of a run whose check failed. */
const CHECK_FAILED = 2;

async function redactCommand(argv: string[], ctx: Context): Promise<number> {
  let args: RedactArgs;
  try {
    args = parseRedactArgs(argv);
  } catch (err) {
    warn(ctx, (err as Error).message);
    warn(ctx, REDACT_USAGE);
    return USAGE_ERROR;
  }
  if (args.help) {
    say(ctx, REDACT_HELP);
    return 0;
  }
  await runRedactCommand(args, ctx);
  return 0;
}

/** Writes `text` to the file at `path`, or to stdout without one; says where the file went. */
function writeOutput(ctx: Context, text: string, path: string | undefined, message: string) {
  if (!path) {
    ctx.stdout.write(text);
    return;
  }
  const file = resolve(path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  say(ctx, `${message}: ${file}`);
}

async function main(argv: string[], ctx: Context): Promise<number> {
  const { command, rest } = splitCommand(argv);
  if (command === "completion") {
    runCompletionCommand(rest, ctx);
    return 0;
  }
  if (command === "redact") return redactCommand(rest, ctx);
  let args: Args;
  try {
    args = parseArgs(rest);
  } catch (err) {
    warn(ctx, (err as Error).message);
    ctx.debug.error(err);
    printUsage(ctx);
    return USAGE_ERROR;
  }

  if (args.help) {
    say(ctx, HELP);
    return 0;
  }
  if (args.version) {
    say(ctx, ctx.version);
    return 0;
  }

  await adoptMisnamedHars(ctx, args.pages);
  const error = validateArgs(args);
  if (error !== null) {
    if (error) warn(ctx, error);
    printUsage(ctx);
    return USAGE_ERROR;
  }

  if (args.listPages) {
    say(ctx, await listPagesReport(ctx, args));
    return 0;
  }

  const target = outputTarget(args, ctx.stdout.isTTY === true && ctx.stdin.isTTY === true);
  ctx.debug.phase("analyze");
  let report = await buildReport(ctx, args);
  ctx.debug.log(
    `pages: ${report.flow.pages.length}${report.compare ? " (and a second side)" : ""}`
  );
  ctx.debug.phase(`render ${target.kind}`);
  if (args.maskHosts) {
    const masked = maskReportHosts(report);
    report = masked.report;
    warn(ctx, masked.note);
  }
  switch (target.kind) {
    case "json":
    case "findings": {
      const findings = target.kind === "findings";
      const json = findings ? reportFindings(report, ctx.version) : reportJson(report, ctx.version);
      writeOutput(
        ctx,
        `${json}\n`,
        target.path,
        findings ? "Findings written" : "Report generated"
      );
      break;
    }
    case "markdown":
    case "csv":
    case "mermaid":
      writeOutput(ctx, reportText(target.kind, report), target.path, "Report generated");
      break;
    case "html":
      say(ctx, `Report generated: ${writeHtmlReport(ctx.assetsDir, report, target)}`);
      break;
    case "tui": {
      // Loaded here alone: Ink and React cost startup time the other formats should not pay
      const { runTui } = await import("./tui/run.js");
      return await runTui(report, ctx.version, ctx.terminal, { mouse: !args.noMouse });
    }
    case "check":
      break;
  }

  const options = checkOptions(args);
  if (!options) return 0;
  const result = runChecks(report, options);
  // Without a report the check result is the output; otherwise stdout keeps the report alone.
  const print = target.kind === "check" ? say : warn;
  if (args.checkOutput) {
    const path = resolve(args.checkOutput);
    // Printed first: a file that cannot be written must not hide the result itself.
    print(ctx, formatCheckResult(result, "text"));
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${formatCheckResult(result, args.checkFormat ?? "text")}\n`);
    } catch (err) {
      throw new Error(`Could not write the check result to ${path}: ${(err as Error).message}`, {
        cause: err,
      });
    }
  } else {
    print(ctx, formatCheckResult(result, args.checkFormat ?? "text"));
  }
  return result.passed ? 0 : CHECK_FAILED;
}

/** Runs the program on the arguments after the command name, and returns its exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  const debug = createDebug((text) => void io.stderr.write(text));
  // It reads the raw arguments, so that it also covers a usage error.
  if (argv.includes("--debug")) debug.enable();
  const ctx: Context = { ...io, debug, classified: new Map() };
  try {
    return await main(argv, ctx);
  } catch (err) {
    warn(ctx, (err as Error).message);
    debug.error(err);
    return USAGE_ERROR;
  } finally {
    debug.end();
  }
}
