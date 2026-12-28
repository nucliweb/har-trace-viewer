import { Console } from "node:console";
import { beforeAll, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { buildReport, parseArgs } from "../src/cli";
import { runTui } from "../src/tui/run";
import type { Terminal } from "../src/tui/run";
import { testContext } from "./helpers/run-cli";

// runTui against streams that pass for a terminal, with the signals of a process of its own.
function fakeTerminal() {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => undefined,
    ref: () => undefined,
    unref: () => undefined,
  });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 120, rows: 40 });
  let written = "";
  stdout.on("data", (chunk: Buffer) => (written += chunk.toString("utf8")));
  const signals = new EventEmitter();
  const terminal = {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    process: signals as unknown as Terminal["process"],
  };
  return { terminal, stdin, signals, written: () => written };
}

const ENTER_ALT_SCREEN = "\u001B[?1049h";
const LEAVE_ALT_SCREEN = "\u001B[?1049l";
const MOUSE_ON = "\u001B[?1000h";

function demoReport() {
  const { context } = testContext();
  return buildReport(context, parseArgs(["--demo"]));
}

const tick = (ms = 50) => new Promise((done) => setTimeout(done, ms));

describe("runTui", () => {
  // Ink patches the console while it renders; the one a test runner installs lacks the class.
  beforeAll(() => {
    if (!("Console" in console)) Object.assign(console, { Console });
  });

  it("takes the screen, returns 0 when the user quits and gives the screen back", async () => {
    const { terminal, stdin, signals, written } = fakeTerminal();
    const running = runTui(await demoReport(), "1.0.0", terminal);

    await tick();
    expect(written()).toContain(ENTER_ALT_SCREEN);
    expect(written()).toContain(MOUSE_ON);
    stdin.write("q");

    expect(await running).toBe(0);
    expect(written().endsWith(LEAVE_ALT_SCREEN)).toBe(true);
    expect(signals.eventNames()).toEqual([]);
  });

  it("does not report the mouse when it starts without it", async () => {
    const { terminal, stdin, written } = fakeTerminal();
    const running = runTui(await demoReport(), "1.0.0", terminal, { mouse: false });

    await tick();
    stdin.write("q");
    await running;

    expect(written()).not.toContain(MOUSE_ON);
  });

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ])("leaves the screen and returns the exit code of a shell on %s", async (signal, code) => {
    const { terminal, signals, written } = fakeTerminal();
    const running = runTui(await demoReport(), "1.0.0", terminal);

    await tick();
    signals.emit(signal);

    expect(await running).toBe(code);
    expect(written().endsWith(LEAVE_ALT_SCREEN)).toBe(true);
    expect(signals.eventNames()).toEqual([]);
  });
});
