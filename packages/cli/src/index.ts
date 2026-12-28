#!/usr/bin/env node
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./run";

// The exit code is set, not forced: what is still being written to a pipe is written first.
process.exitCode = await run(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
  stdin: process.stdin,
  version: __HTV_VERSION__,
  assetsDir: dirname(fileURLToPath(import.meta.url)),
  terminal: { stdin: process.stdin, stdout: process.stdout, process },
});
