import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { readHarJson, readRecording } from "../src/recording";
import { secretHar } from "../../core/tests/helpers/secret-har";
import { testContext } from "./helpers/run-cli";
import type { Context } from "../src/io";

const dirs: string[] = [];
function tempFile(name: string, content: string | Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "htv-recording-"));
  dirs.push(dir);
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let ctx: Context;
beforeEach(() => {
  ctx = testContext().context;
});

/** Gives the run the given bytes on its standard input, or a terminal for null. */
function stubStdin(input: Buffer | null) {
  ctx = testContext(input === null ? { stdinIsTTY: true } : { input }).context;
}

const har = JSON.stringify(secretHar());

describe("readRecording", () => {
  it("parses a HAR file and a gzipped HAR file", async () => {
    const plain = await readRecording(ctx, "har", tempFile("page.har", har));
    const zipped = await readRecording(ctx, "har", tempFile("page.har.gz", gzipSync(har)));
    expect(plain.length).toBeGreaterThan(0);
    expect(zipped.length).toBe(plain.length);
  });

  it.each([
    ["is not JSON", "hello", "expected a HAR, but the file is not valid JSON"],
    [
      "is JSON that is no recording",
      '{"a":1}',
      "expected a HAR (log.entries) but found neither a HAR nor a Chrome trace",
    ],
    ["is a Chrome trace", '{"traceEvents":[]}', "expected a HAR but this is a Chrome trace"],
  ])("starts the error with the file when it %s", async (_case, content, message) => {
    const path = tempFile("page.har", content);
    await expect(readRecording(ctx, "har", path)).rejects.toThrow(`${path}: ${message}`);
  });

  it("names a missing file", async () => {
    await expect(readRecording(ctx, "har", "/nonexistent/page.har")).rejects.toThrow(
      "/nonexistent/page.har: no such file or directory"
    );
  });

  it("expects a trace when asked for one and given a HAR", async () => {
    const path = tempFile("page.json", har);
    await expect(readRecording(ctx, "trace", path)).rejects.toThrow(
      `${path}: expected a Chrome trace but this is a HAR`
    );
  });

  it("reads the standard input for -, gunzipping a gzip stream", async () => {
    stubStdin(Buffer.from(har));
    const plain = await readRecording(ctx, "har", "-");
    stubStdin(gzipSync(har));
    const zipped = await readRecording(ctx, "har", "-");
    expect(plain.length).toBeGreaterThan(0);
    expect(zipped.length).toBe(plain.length);
  });

  it("names the standard input as stdin in its errors", async () => {
    stubStdin(Buffer.from("hello"));
    await expect(readRecording(ctx, "har", "-")).rejects.toThrow(
      "stdin: expected a HAR, but the file is not valid JSON"
    );
  });

  it("asks for piped input when the standard input is a terminal", async () => {
    stubStdin(null);
    await expect(readRecording(ctx, "har", "-")).rejects.toThrow(
      "stdin: this is a terminal, not a HAR; pipe one in"
    );
  });

  it("refuses an empty standard input", async () => {
    stubStdin(Buffer.alloc(0));
    await expect(readRecording(ctx, "har", "-")).rejects.toThrow("stdin: no input; pipe a HAR in");
  });
});

describe("readHarJson", () => {
  it("returns the JSON the HAR holds, untouched by the parser", async () => {
    expect(await readHarJson(ctx, tempFile("page.har", har))).toEqual(JSON.parse(har));
  });

  it("starts the error with the file for a trace", async () => {
    const path = tempFile("trace.json", '{"traceEvents":[]}');
    await expect(readHarJson(ctx, path)).rejects.toThrow(
      `${path}: expected a HAR but this is a Chrome trace`
    );
  });
});
