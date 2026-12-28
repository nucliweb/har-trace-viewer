// What the program touches from outside, so that `run` can be called in process: the real process
// supplies it in index.ts, a test supplies buffers. Nothing below `run` reaches for `process`.

import type { Terminal } from "./tui/run.js";
import type { createDebug } from "./debug";

/** Where text goes: what a `process.stdout` or `process.stderr` offers. */
interface Output {
  write(text: string): unknown;
  /** True for a terminal; the report goes to the terminal UI only then. */
  isTTY?: boolean;
}

/** Where input comes from: what `process.stdin` offers. */
interface Input extends AsyncIterable<Uint8Array | string> {
  isTTY?: boolean;
}

export interface Io {
  stdout: Output;
  stderr: Output;
  stdin: Input;
  /** The version of the package, which the reports carry. */
  version: string;
  /** The folder of the built files that go with the program: web/, demo-flow.json. */
  assetsDir: string;
  /** The terminal the interactive UI takes over; used only when that UI starts. */
  terminal: Terminal;
}

type Debug = ReturnType<typeof createDebug>;

/** The io of one run, with the state that must not outlive it. */
export interface Context extends Io {
  debug: Debug;
  /** Files parsed to learn what they are: the report takes them from here instead of reading again. */
  classified: Map<string, unknown>;
}

/** A line on stdout. */
export const say = (io: Pick<Io, "stdout">, line: string) => void io.stdout.write(`${line}\n`);

/** A line on stderr. */
export const warn = (io: Pick<Io, "stderr">, line: string) => void io.stderr.write(`${line}\n`);
