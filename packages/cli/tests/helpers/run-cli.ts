// Runs the program in process, against the sources: what a test of an output or of an exit code
// needs, without starting node. What only a real process shows (the bundle starting, the exit code
// reaching the shell, pipes, signals, a terminal) stays with the tests that spawn dist/index.js.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDebug } from "../../src/debug";
import type { Context, Io } from "../../src/io";
import { run } from "../../src/run";

const CLI_ROOT = resolve(__dirname, "..", "..");
const { version } = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf8")) as {
  version: string;
};

export interface CliResult {
  /** The exit code. */
  status: number;
  stdout: string;
  stderr: string;
}

export interface CliInput {
  /** What a pipe on stdin carries; without it stdin is an empty pipe, never a terminal. */
  input?: string | Buffer;
  /** Stdin is a terminal: nothing to read, as in a shell with no pipe. */
  stdinIsTTY?: boolean;
  /** Stdout is a terminal. */
  stdoutIsTTY?: boolean;
  /** The working directory of the run, which relative paths resolve against. */
  cwd?: string;
}

/** The io of a run, and what was written to its streams. */
export function testIo({ input = "", stdinIsTTY = false, stdoutIsTTY = false }: CliInput = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    stdout: { write: (text) => out.push(text), isTTY: stdoutIsTTY },
    stderr: { write: (text) => err.push(text) },
    stdin: Object.assign(
      (async function* () {
        if (!stdinIsTTY && input.length > 0) yield Buffer.from(input);
      })(),
      { isTTY: stdinIsTTY }
    ),
    version,
    // The files a build puts next to the program: web/ and demo-flow.json.
    assetsDir: join(CLI_ROOT, "dist"),
    terminal: {
      get stdin(): never {
        throw new Error("The terminal UI is not for an in-process test");
      },
      get stdout(): never {
        throw new Error("The terminal UI is not for an in-process test");
      },
      get process(): never {
        throw new Error("The terminal UI is not for an in-process test");
      },
    },
  };
  return { io, stdout: () => out.join(""), stderr: () => err.join("") };
}

/** A context for the parts of the program that run below `run`. */
export function testContext(input?: CliInput) {
  const made = testIo(input);
  const context: Context = {
    ...made.io,
    debug: createDebug(() => undefined),
    classified: new Map(),
  };
  return { ...made, context };
}

/** `htv <args>` in process. */
export async function runCli(args: string[], input?: CliInput): Promise<CliResult> {
  const { io, stdout, stderr } = testIo(input);
  const previous = process.cwd();
  if (input?.cwd) process.chdir(input.cwd);
  try {
    const status = await run(args, io);
    return { status, stdout: stdout(), stderr: stderr() };
  } finally {
    process.chdir(previous);
  }
}
