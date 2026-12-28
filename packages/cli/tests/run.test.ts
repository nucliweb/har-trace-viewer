import { describe, expect, it } from "vitest";
import { run } from "../src/run";
import { runCli, testIo } from "./helpers/run-cli";

describe("run", () => {
  it("prints the version and returns 0", async () => {
    const { io, stdout, stderr } = testIo();

    expect(await run(["--version"], io)).toBe(0);
    expect(stdout()).toBe(`${io.version}\n`);
    expect(stderr()).toBe("");
  });

  it("returns 1 with the usage on stderr for an unknown flag, and leaves stdout empty", async () => {
    const res = await runCli(["--nope"]);

    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain("Unknown option");
    expect(res.stderr).toContain("Usage: htv");
  });

  it("ends each run with a state of its own: --debug of one run does not reach the next", async () => {
    const first = await runCli(["--demo", "--format", "json", "--debug"]);
    const second = await runCli(["--demo", "--format", "json"]);

    expect(first.stderr).toMatch(/^debug: /m);
    expect(first.stderr).toMatch(/debug: total: \d+ ms\n$/);
    expect(second.stderr).toBe("");
  });

  it("does not leave a handle open: the process-wide listeners are as they were", async () => {
    const before = process.listenerCount("exit");

    await runCli(["--demo", "--format", "json", "--debug"]);

    expect(process.listenerCount("exit")).toBe(before);
  });
});
