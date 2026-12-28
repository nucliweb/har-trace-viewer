import { afterEach, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

// What only a real process shows, run against the built bundle: that it starts, that its exit code
// reaches the shell, that stdin and pipes work, and that the process ends on its own. The output
// of each command and its exit code are tested in process, in the other files.
const CLI_ROOT = resolve(__dirname, "..");
const DIST_ENTRY = join(CLI_ROOT, "dist", "index.js");
const HAR = join(CLI_ROOT, "..", "core", "tests", "fixtures", "webperf-snippets.har.fixture.json");
const { version } = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf8")) as {
  version: string;
};

const htv = (args: string[], input: string | Buffer = "") =>
  spawnSync("node", [DIST_ENTRY, ...args], { encoding: "utf-8", input, timeout: 30_000 });

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the built bundle as a process", () => {
  it("starts and prints its version", () => {
    const res = htv(["--version"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe(`${version}\n`);
  });

  it("writes a report of every kind it can from the files next to the bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "htv-process-"));
    dirs.push(dir);
    const html = join(dir, "demo.html");

    const res = htv(["--demo", "-o", html]);

    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(html, "utf-8")).toContain("__HTV_FLOW__");
  });

  it("hands the exit code of a failed check, a usage error and a missing file to the shell", () => {
    const failed = htv([HAR, "--format", "csv", "--budget", "transfer=1kb"]);
    expect(failed.status).toBe(2);
    expect(failed.stderr).toContain("transfer");

    expect(htv(["--nope"]).status).toBe(1);
    const missing = htv(["/nonexistent/page.har", "--format", "json"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toBe("/nonexistent/page.har: no such file or directory\n");
  });

  it("reads a gzipped HAR piped on stdin and ends by itself", () => {
    const res = htv(["-", "--format", "csv"], gzipSync(readFileSync(HAR)));
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout.split("\n")[0]).toMatch(/url/i);
  });

  it("tells a terminal on stdin from a pipe: with an empty pipe it asks for input", () => {
    const res = htv(["-", "--format", "csv"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("no input");
  });

  it("ends when the reader of its stdout is gone, as in `htv ... | head`", async () => {
    const child = spawn("node", [DIST_ENTRY, HAR, "--format", "json"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const first = await new Promise<number>((done) =>
      child.stdout.once("data", (chunk: Buffer) => {
        child.stdout.destroy();
        done(chunk.length);
      })
    );
    const code = await new Promise<number | null>((done) => {
      const timer = setTimeout(() => {
        child.kill();
        done(null);
      }, 20_000);
      child.once("exit", (status) => {
        clearTimeout(timer);
        done(status);
      });
    });

    expect(first).toBeGreaterThan(0);
    expect(code, "the process must end on its own").not.toBeNull();
  });

  it("closes the debug log with its total when the process ends", () => {
    const res = htv(["--demo", "--format", "json", "--debug"]);
    expect(res.status).toBe(0);
    expect(res.stderr.trimEnd().split("\n").at(-1)).toMatch(/^debug: total: \d+ ms$/);
  });
});
