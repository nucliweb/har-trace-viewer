import { describe, it, expect, afterEach } from "vitest";
import { FLOW_VERSION } from "@htv/core";
import { runCli } from "./helpers/run-cli";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, bundleHtml, outputTarget, validateArgs } from "../src/cli";
import { firefoxHar, twoPageHar } from "../../core/tests/helpers/firefox-har";
import { wptHar } from "../../core/tests/helpers/wpt-har";

const CLI_ROOT = resolve(__dirname, "..");
const FIXTURES = resolve(CLI_ROOT, "..", "core", "tests", "fixtures");
const HAR = join(FIXTURES, "webperf-snippets.har.fixture.json");
const TRACE = join(FIXTURES, "webperf-snippets.trace.fixture.json");

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "htv-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function extractCompare(html: string): Record<string, unknown> | null {
  const match = html.match(/window\.__HTV_COMPARE__ = (.*?);<\/script>/s);
  return match ? JSON.parse(match[1]) : null;
}

function extractFlow(html: string): Record<string, unknown> {
  const match = html.match(/window\.__HTV_FLOW__ = (.*?);<\/script>/s);
  if (!match) throw new Error("window.__HTV_FLOW__ not found in index.html");
  return JSON.parse(match[1]);
}

describe("parseArgs", () => {
  it("parses a single page with har and trace", () => {
    expect(
      parseArgs(["--page", "Home", "--har", "a.har", "--trace", "t.json", "--output", "out"])
    ).toEqual({
      pages: [{ name: "Home", har: "a.har", trace: "t.json" }],
      output: "out",
      bundle: false,
    });
  });

  it("assigns --har and --trace to the most recent --page", () => {
    const { pages } = parseArgs([
      "--page",
      "A",
      "--har",
      "a",
      "--page",
      "B",
      "--har",
      "b",
      "--trace",
      "t",
    ]);
    expect(pages).toEqual([
      { name: "A", har: "a" },
      { name: "B", har: "b", trace: "t" },
    ]);
  });

  it("attaches --select to the most recent --page", () => {
    const { pages } = parseArgs(["--page", "A", "--har", "a", "--select", "page_2", "--page", "B"]);
    expect(pages).toEqual([
      { name: "A", har: "a", select: "page_2" },
      { name: "B", har: "" },
    ]);
  });

  it("attaches --runs to the most recent --har", () => {
    const runs = (value: string) => parseArgs(["--har", "a", "--runs", value]).pages[0].runs;
    expect(runs("median")).toEqual({ mode: "median" });
    expect(runs("median:fcp")).toEqual({ mode: "median", metric: "fcp" });
    expect(runs("Median:onload")).toEqual({ mode: "median", metric: "onLoad" });
    expect(runs("all")).toEqual({ mode: "all" });
    expect(runs("2")).toEqual({ mode: "run", run: 2 });
    expect(parseArgs(["--har", "a"]).pages[0]).not.toHaveProperty("runs");
  });

  it("rejects a --runs value it cannot read", () => {
    for (const value of ["best", "0", "median:speed", "1.5"]) {
      expect(() => parseArgs(["--har", "a", "--runs", value])).toThrow(`Invalid --runs "${value}"`);
    }
  });

  it("sets listPages with --list-pages", () => {
    expect(parseArgs(["--har", "a", "--list-pages"]).listPages).toBe(true);
    expect(parseArgs(["--har", "a"]).listPages).toBeUndefined();
  });

  it('creates "Page 1" when --har has no preceding --page', () => {
    expect(parseArgs(["--har", "a.har"]).pages).toEqual([{ name: "Page 1", har: "a.har" }]);
  });

  it("accepts -o as an alias of --output", () => {
    expect(parseArgs(["-o", "dir"]).output).toBe("dir");
  });

  it("sets bundle with --bundle", () => {
    expect(parseArgs(["--bundle"]).bundle).toBe(true);
    expect(parseArgs([]).bundle).toBe(false);
  });

  it("parses --region cn and --region default", () => {
    expect(parseArgs(["--har", "a.har", "--region", "cn"]).region).toBe("cn");
    expect(parseArgs(["--region", "default"]).region).toBe("default");
  });

  it("leaves region undefined when --region is absent", () => {
    expect(parseArgs(["--har", "a.har"]).region).toBeUndefined();
  });

  it("parses --compare-region, and rejects an unknown one", () => {
    expect(parseArgs(["--compare-region", "cn"]).compareRegion).toBe("cn");
    expect(parseArgs(["--har", "a.har"]).compareRegion).toBeUndefined();
    expect(() => parseArgs(["--compare-region", "eu"])).toThrow(/default, cn/);
  });

  it("rejects an unknown region listing the valid values", () => {
    expect(() => parseArgs(["--region", "eu"])).toThrow(/default, cn/);
    expect(() => parseArgs(["--region"])).toThrow(/region/);
  });

  it("throws the parseArgs error for an unknown option", () => {
    expect(() => parseArgs(["--foo"])).toThrow(/Unknown option '--foo'/);
  });

  it("takes a positional .har or .har.gz as the --har of the preceding page", () => {
    expect(parseArgs(["page.har"]).pages).toEqual([{ name: "Page 1", har: "page.har" }]);
    expect(
      parseArgs(["--page", "Home", "home.HAR.GZ", "--page", "Cart", "cart.har"]).pages
    ).toEqual([
      { name: "Home", har: "home.HAR.GZ" },
      { name: "Cart", har: "cart.har" },
    ]);
  });

  it("takes a positional .json or .json.gz as the --trace of the preceding page", () => {
    expect(parseArgs(["--page", "Home", "home.har", "home.json.gz"]).pages).toEqual([
      { name: "Home", har: "home.har", trace: "home.json.gz" },
    ]);
  });

  it("rejects a positional argument that is neither a HAR nor a trace", () => {
    expect(() => parseArgs(["stray"])).toThrow(
      'Unexpected argument "stray": pass HAR files as .har or .har.gz (or - for stdin) and traces as .json or .json.gz, or use --har and --trace.'
    );
  });

  it("sets compare with --compare", () => {
    expect(parseArgs(["--har", "a.har", "--compare", "-o", "out"]).compare).toBe(true);
    expect(parseArgs(["--har", "a.har", "-o", "out"])).not.toHaveProperty("compare");
  });

  it("collects --compare-with, --compare-trace and --compare-select into the second flow", () => {
    expect(
      parseArgs([
        "--har",
        "a.har",
        "--compare-with",
        "b.har",
        "--compare-trace",
        "b.json",
        "--compare-select",
        "page_1_1_1",
        "-o",
        "out",
      ]).compareWith
    ).toEqual({ har: "b.har", trace: "b.json", select: "page_1_1_1" });
  });

  it("parses --format and rejects an unknown one listing the valid values", () => {
    expect(parseArgs(["--format", "json"]).format).toBe("json");
    expect(parseArgs(["--format", "findings"]).format).toBe("findings");
    expect(parseArgs(["--format", "markdown"]).format).toBe("markdown");
    expect(parseArgs([]).format).toBeUndefined();
    expect(() => parseArgs(["--format", "xml"])).toThrow(
      'Invalid --format "xml". Valid values: tui, html, json, findings, markdown, csv, mermaid.'
    );
  });

  it("sets help and version with long and short flags", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--version"]).version).toBe(true);
    expect(parseArgs(["-v"]).version).toBe(true);
    expect(parseArgs([]).help).toBeUndefined();
  });
});

describe("--help, --version and --output (built CLI)", () => {
  const pkgVersion = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf-8")).version;

  it("prints the usage to stdout and exits 0 with --help", async () => {
    const res = await runCli(["--help"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("Usage");
    expect(res.stdout).toContain("--bundle");
    expect(res.stdout).toContain("Example");
    expect(res.stdout).toContain("tui | html | json | findings");
    expect(res.stdout).toContain("findings, waterfall,");
    expect(res.stdout).toContain("--runs <median|all|N>");
  });

  it("lists every output format and the --output extensions that pick one", async () => {
    const { stdout } = await runCli(["--help"]);
    const flat = stdout.replace(/\s+/g, " ");
    expect(flat).toContain("tui | html | json | findings | markdown | csv | mermaid.");
    expect(flat).toContain("[--format tui|html|json|findings|markdown|csv|mermaid]");
    expect(flat).toMatch(/file\.md, file\.csv/);
  });

  it("mentions every option parseArgs accepts", async () => {
    const { stdout } = await runCli(["--help"]);
    for (const flag of [
      "--page",
      "--har",
      "--trace",
      "--select",
      "--runs",
      "--list-pages",
      "--compare",
      "--compare-with",
      "--compare-trace",
      "--compare-select",
      "--compare-region",
      "--output",
      "--format",
      "--bundle",
      "--region",
      "--budget",
      "--budget-strict",
      "--fail-on",
      "--mask-hosts",
      "--help",
      "--version",
    ]) {
      expect(stdout, flag).toContain(flag);
    }
  });

  it("prints the package.json version and exits 0 with --version", async () => {
    const res = await runCli(["--version"]);
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe(pkgVersion);
  });

  it("exits 1 with Unknown option and the usage for an unknown flag", async () => {
    const res = await runCli(["--foo"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Unknown option '--foo'");
    expect(res.stderr).toContain("Usage");
  });

  it("writes a single file to a .html output path with --bundle", async () => {
    const target = join(makeTempDir(), "out.html");
    const res = await runCli(["--har", HAR, "--output", target, "--bundle"]);
    expect(res.status).toBe(0);
    expect(readFileSync(target, "utf-8")).toContain("window.__HTV_FLOW__");
    expect(readdirSync(join(target, ".."))).toEqual(["out.html"]);
  });

  it("writes a self-contained single file to a .html output path, --bundle or not", async () => {
    const target = join(makeTempDir(), "out.html");
    const res = await runCli(["--har", HAR, "--output", target]);
    expect(res.status, res.stderr).toBe(0);
    const html = readFileSync(target, "utf-8");
    expect(html).toContain("window.__HTV_FLOW__");
    expect(html).not.toContain("./assets/");
    expect(readdirSync(join(target, ".."))).toEqual(["out.html"]);
  });

  it("reads a gzipped HAR", async () => {
    const dir = makeTempDir();
    const gz = join(dir, "a.har.gz");
    writeFileSync(gz, gzipSync(readFileSync(HAR)));
    const res = await runCli(["--har", gz, "--output", join(dir, "out")]);
    expect(res.status).toBe(0);
  });
});

describe("usage errors (built CLI)", () => {
  it("exits 1 and prints usage without arguments", async () => {
    const res = await runCli([]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("Usage:");
  });

  it("exits 1 listing the valid values when --region is unknown", async () => {
    const res = await runCli([
      "--har",
      HAR,
      "--region",
      "mars",
      "--output",
      join(makeTempDir(), "out"),
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Invalid --region "mars"');
    expect(res.stderr).toContain("default, cn");
  });

  it("exits 1 with a Missing --har message when a page has no har", async () => {
    const res = await runCli(["--page", "X", "--output", join(makeTempDir(), "out")]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Missing --har for page "X"');
  });

  it("exits 1 explaining that a trace given alone needs the HAR of its recording", async () => {
    const res = await runCli([TRACE, "--output", join(makeTempDir(), "out")]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(
      `${TRACE} is a Chrome trace: it needs the HAR of the same recording, e.g. htv page.har ${TRACE}`
    );
    expect(res.stderr).not.toContain("Missing --har");
  });
});

describe("a HAR saved with a .json name (built CLI)", () => {
  it("reports a HAR given alone as .json, which its name alone would read as a trace", async () => {
    const output = join(makeTempDir(), "report.json");
    const res = await runCli([HAR, "--output", output]);
    expect(res.stderr).not.toContain("is a Chrome trace");
    expect(res.status).toBe(0);
    expect(JSON.parse(readFileSync(output, "utf8")).flow.pages).toHaveLength(1);
  });

  it("still asks for the HAR when the lone .json file is a trace", async () => {
    const res = await runCli([TRACE, "--output", join(makeTempDir(), "out")]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("is a Chrome trace: it needs the HAR of the same recording");
  });
});

describe("files given without a flag are classified by content (built CLI)", () => {
  const stage = (names: Record<string, string>, gzip = false) => {
    const dir = makeTempDir();
    for (const [name, source] of Object.entries(names)) {
      const data = readFileSync(source);
      writeFileSync(join(dir, name), gzip ? gzipSync(data) : data);
    }
    return dir;
  };
  const report = async (args: string[]) => {
    const res = await runCli([...args, "--format", "json"]);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const [page] = JSON.parse(res.stdout).flow.pages;
    return page;
  };

  it.each([
    ["HAR first", ["capture.json", "trace.json"]],
    ["trace first", ["trace.json", "capture.json"]],
  ])("takes a HAR and a trace both named .json by content, %s", async (_label, order) => {
    const dir = stage({ "capture.json": HAR, "trace.json": TRACE });
    const page = await report(order.map((name) => join(dir, name)));
    expect(page.har.entries.length).toBeGreaterThan(0);
    expect(page.trace).toBeTruthy();
  });

  it.each([
    ["not valid JSON", "not json", "broken.json: expected a HAR, but the file is not valid JSON"],
    [
      "neither recording",
      '{"foo":1}',
      "other.json: expected a HAR (log.entries) but found neither a HAR nor a Chrome trace",
    ],
  ])("says what is wrong with a lone .json that is %s", async (_label, text, message) => {
    const dir = makeTempDir();
    const file = join(dir, message.split(":")[0]);
    writeFileSync(file, text);
    const res = await runCli([file, "--format", "json"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(`${dir}/${message}`);
    expect(res.stderr).not.toContain("is a Chrome trace");
  });

  it("takes gzipped files by content too", async () => {
    const dir = stage({ "capture.json.gz": HAR, "trace.json.gz": TRACE }, true);
    const page = await report([join(dir, "trace.json.gz"), join(dir, "capture.json.gz")]);
    expect(page.trace).toBeTruthy();
  });

  it("keeps a .har with a .json trace working", async () => {
    const dir = stage({ "page.har": HAR, "trace.json": TRACE });
    expect((await report([join(dir, "page.har"), join(dir, "trace.json")])).trace).toBeTruthy();
  });

  it("names both files when two .json files are traces", async () => {
    const dir = stage({ "a.json": TRACE, "b.json": TRACE });
    const res = await runCli([join(dir, "a.json"), join(dir, "b.json")]);
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain(`${join(dir, "a.json")} is a Chrome trace`);
    expect(res.stderr).toContain(`${join(dir, "b.json")} is a Chrome trace`);
  });

  it("names both files when two .json files are HARs", async () => {
    const dir = stage({ "a.json": HAR, "b.json": HAR });
    const res = await runCli([join(dir, "a.json"), join(dir, "b.json")]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(`${join(dir, "a.json")} is a HAR`);
    expect(res.stderr).toContain(`${join(dir, "b.json")} is a HAR`);
  });

  it("keeps one pair per --page", async () => {
    const dir = stage({ "a.json": HAR, "at.json": TRACE, "b.json": HAR });
    const res = await runCli([
      "--page",
      "A",
      join(dir, "at.json"),
      join(dir, "a.json"),
      "--page",
      "B",
      join(dir, "b.json"),
      "--format",
      "json",
    ]);
    expect(res.status).toBe(0);
    const pages = JSON.parse(res.stdout).flow.pages;
    expect(pages.map((p: { trace?: unknown }) => Boolean(p.trace))).toEqual([true, false]);
  });

  it("reports three .json files for one page as too many", async () => {
    const dir = stage({ "a.json": HAR, "b.json": TRACE, "c.json": TRACE });
    const res = await runCli(["a.json", "b.json", "c.json"].map((n) => join(dir, n)));
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("3 .json files");
  });

  describe("a missing file is reported as missing", () => {
    const missing = async (args: (dir: string) => string[], file: string) => {
      const dir = stage({ "page.har": HAR });
      const res = await runCli(args(dir));
      expect(res.status).toBe(1);
      expect(res.stdout).toBe("");
      expect(res.stderr.trim()).toBe(`${join(dir, file)}: no such file or directory`);
    };
    it("for a .json given alone", () =>
      missing((d) => [join(d, "gone.json"), "--format", "json"], "gone.json"));
    it("for a .har", () => missing((d) => [join(d, "gone.har"), "--format", "json"], "gone.har"));
    it("for --trace", () =>
      missing((d) => ["--trace", join(d, "gone.json"), "--format", "json"], "gone.json"));
    it("for the trace of a page", () =>
      missing((d) => [join(d, "page.har"), join(d, "gone.json"), "--format", "json"], "gone.json"));
    it("for --har", () =>
      missing((d) => ["--har", join(d, "gone.json"), "--format", "json"], "gone.json"));
    it("for --compare-with", () =>
      missing(
        (d) => [join(d, "page.har"), "--compare-with", join(d, "gone.json"), "--format", "json"],
        "gone.json"
      ));
    it("for --compare-trace", () =>
      missing(
        (d) => [
          join(d, "page.har"),
          "--compare-with",
          join(d, "page.har"),
          "--compare-trace",
          join(d, "gone.json"),
          "--format",
          "json",
        ],
        "gone.json"
      ));
  });
});

describe("unreadable recordings (built CLI)", () => {
  const fail = async (args: string[]) => {
    const res = await runCli(args);
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr.trim().split("\n")).toHaveLength(1);
    expect(res.stderr).not.toMatch(/TypeError|Cannot read|at .*\(/);
    return res.stderr.trim();
  };
  const write = (name: string, content: string) => {
    const path = join(makeTempDir(), name);
    writeFileSync(path, content);
    return path;
  };

  it("names a missing .har.gz file instead of crashing on an unhandled stream error", async () => {
    const path = join(makeTempDir(), "missing.har.gz");
    const message = await fail([path, "--format", "json"]);
    expect(message).toContain(path);
    expect(message).toMatch(/no such file/i);
  });

  it("names a missing plain HAR file", async () => {
    const path = join(makeTempDir(), "missing.har");
    expect(await fail([path, "--format", "json"])).toContain(path);
  });

  it("says a trace passed as the HAR is a trace", async () => {
    expect(await fail(["--har", TRACE, "--format", "json"])).toBe(
      `${TRACE}: expected a HAR but this is a Chrome trace`
    );
  });

  it("says a HAR passed as the trace is a HAR", async () => {
    expect(await fail(["--har", HAR, "--trace", HAR, "--format", "json"])).toBe(
      `${HAR}: expected a Chrome trace but this is a HAR`
    );
  });

  it("says a text file is not JSON", async () => {
    const path = write("notes.har", "this is not json");
    expect(await fail([path, "--format", "json"])).toContain(
      `${path}: expected a HAR, but the file is not valid JSON`
    );
  });

  it("says other JSON is neither a HAR nor a trace", async () => {
    const path = write("other.har", '{"foo":1}');
    expect(await fail([path, "--format", "json"])).toBe(
      `${path}: expected a HAR (log.entries) but found neither a HAR nor a Chrome trace`
    );
  });

  it("reads an array-format trace like a traceEvents one", async () => {
    const events = (JSON.parse(readFileSync(TRACE, "utf-8")) as { traceEvents: unknown[] })
      .traceEvents;
    const path = write("events.json", JSON.stringify(events));
    const res = await runCli(["--har", HAR, "--trace", path, "--format", "json"]);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe("");
  });

  it("names the file for --list-pages too", async () => {
    expect(await fail(["--har", TRACE, "--list-pages"])).toContain(TRACE);
  });
});

describe("validateArgs — a trace without its HAR", () => {
  const traceOnly = { name: "Home", har: "", trace: "home.json.gz" };
  const hint =
    "home.json.gz is a Chrome trace: it needs the HAR of the same recording, e.g. htv page.har home.json.gz";

  it("names the trace instead of a missing --har, for a page and for --list-pages", () => {
    expect(validateArgs({ pages: [traceOnly], output: "out", bundle: false })).toBe(hint);
    expect(
      validateArgs({ pages: [traceOnly], output: "out", bundle: false, listPages: true })
    ).toBe(hint);
  });
});

describe("end to end without --bundle (built CLI)", () => {
  it("generates index.html and assets with the flow injected safely", async () => {
    const dir = makeTempDir();
    const hostileHar = JSON.parse(readFileSync(HAR, "utf-8"));
    hostileHar.log.entries[0].request.url += "?q=</script><script>alert(1)</script>";
    const harPath = join(dir, "hostile.har");
    writeFileSync(harPath, JSON.stringify(hostileHar));
    const out = join(dir, "report");

    const res = await runCli([
      "--page",
      "My Page",
      "--har",
      harPath,
      "--trace",
      TRACE,
      "--output",
      out,
    ]);
    expect(res.status, res.stderr).toBe(0);

    const assets = readdirSync(join(out, "assets"));
    expect(assets.filter((f) => /^index-.*\.js$/.test(f))).toHaveLength(1);
    expect(assets.filter((f) => /^parse\.worker-.*\.js$/.test(f)).length).toBeLessThanOrEqual(1);
    expect(assets.filter((f) => f.endsWith(".css"))).toHaveLength(1);

    const html = readFileSync(join(out, "index.html"), "utf-8");
    const flow = extractFlow(html) as { pages: { name: string }[] };
    for (const key of ["pages", "steps", "pageAnalyses"]) {
      expect(flow).toHaveProperty(key);
    }
    expect(flow.pages[0].name).toBe("My Page");

    const payload = html.match(/window\.__HTV_FLOW__ = (.*?);<\/script>/s)![1];
    expect(payload.toLowerCase()).not.toContain("</script");
    expect(JSON.stringify(flow)).toContain("</script><script>alert(1)</script>");
  });
});

describe("embedded flow size (built CLI)", async () => {
  interface EmbeddedEntry {
    url: string;
    responseHeaders: Record<string, string>;
  }
  interface EmbeddedFlow {
    pages: { har: { entries: EmbeddedEntry[] } }[];
    steps: Record<string, unknown>[];
  }

  async function generate(): Promise<EmbeddedFlow> {
    const out = join(makeTempDir(), "report");
    const res = await runCli(["--page", "Home", "--har", HAR, "--trace", TRACE, "--output", out]);
    expect(res.status, res.stderr).toBe(0);
    return extractFlow(readFileSync(join(out, "index.html"), "utf-8")) as unknown as EmbeddedFlow;
  }

  it("steps reference the page entries by index instead of embedding copies", async () => {
    const flow = await generate();
    const { entries } = flow.pages[0].har;

    const refs = flow.steps.flatMap((step) => [
      ...((step.resourceRefs as number[] | undefined) ?? []),
      ...((step.cacheResourceRefs as number[] | undefined) ?? []),
    ]);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(entries[ref]).toBeDefined();
    for (const step of flow.steps) {
      expect(step).not.toHaveProperty("resources");
      expect(step).not.toHaveProperty("cacheResources");
    }
  });

  it("embeds only the allow-listed response headers", async () => {
    const names = new Set(
      (await generate()).pages[0].har.entries.flatMap((e) => Object.keys(e.responseHeaders))
    );

    expect(names.has("cache-control")).toBe(true);
    expect(names.has("x-matched-path")).toBe(false);
    expect(names.has("content-disposition")).toBe(false);
  });
});

describe("client region (built CLI)", () => {
  // Same HAR with a 320 ms DNS lookup and a 650 ms connection for the document: latencies
  // compatible with GFW routing.
  function writeSlowHar(dir: string): string {
    const har = JSON.parse(readFileSync(HAR, "utf-8"));
    har.log.entries[0].timings.dns = 320;
    har.log.entries[0].timings.connect = 650;
    const harPath = join(dir, "slow.har");
    writeFileSync(harPath, JSON.stringify(har));
    return harPath;
  }

  interface EmbeddedFlow {
    version: number;
    clientRegion: string;
    hints: { suggestedClientRegion?: { region: string; reason: string } };
    pageAnalyses: { nodes: { id: string }[] }[];
  }

  it("draws the GFW topology and prints a note when latencies suggest China", async () => {
    const dir = makeTempDir();
    const out = join(dir, "report");

    const res = await runCli(["--har", writeSlowHar(dir), "--output", out]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).toContain(
      "Note: latencies look compatible with China/GFW routing (document DNS 320ms ≥ 300ms, max TCP connect 650ms ≥ 500ms), so the report draws the GFW topology. A slow or mobile network shows the same latencies: pass --region default to draw the default topology."
    );

    const flow = extractFlow(
      readFileSync(join(out, "index.html"), "utf-8")
    ) as unknown as EmbeddedFlow;
    expect(flow.version).toBe(FLOW_VERSION);
    expect(flow.clientRegion).toBe("cn");
    expect(flow.hints.suggestedClientRegion?.region).toBe("cn");
    expect(flow.pageAnalyses[0].nodes.map((n) => n.id)).toContain("gfw");
  });

  const hasGfw = (flow: EmbeddedFlow) => flow.pageAnalyses[0].nodes.some((n) => n.id === "gfw");

  it("draws each side of a comparison with the region its own latencies suggest", async () => {
    const dir = makeTempDir();
    const chinaFirst = await runCli([
      "--har",
      writeSlowHar(dir),
      "--compare-with",
      HAR,
      "--format",
      "json",
    ]);
    expect(chinaFirst.status, chinaFirst.stderr).toBe(0);
    const first = JSON.parse(chinaFirst.stdout) as { a: EmbeddedFlow; b: EmbeddedFlow };
    expect([first.a.clientRegion, hasGfw(first.a)]).toEqual(["cn", true]);
    expect([first.b.clientRegion, hasGfw(first.b)]).toEqual(["default", false]);

    const chinaSecond = await runCli([
      "--har",
      HAR,
      "--compare-with",
      writeSlowHar(dir),
      "--format",
      "json",
    ]);
    expect(chinaSecond.status, chinaSecond.stderr).toBe(0);
    const second = JSON.parse(chinaSecond.stdout) as { a: EmbeddedFlow; b: EmbeddedFlow };
    expect([second.a.clientRegion, hasGfw(second.a)]).toEqual(["default", false]);
    expect([second.b.clientRegion, hasGfw(second.b)]).toEqual(["cn", true]);
    expect(chinaSecond.stderr).toContain(
      "Note: B's latencies look compatible with China/GFW routing (document DNS 320ms ≥ 300ms, max TCP connect 650ms ≥ 500ms), so the report draws B with the GFW topology. A slow or mobile network shows the same latencies: pass --compare-region default to draw B with the default topology."
    );
    expect(chinaSecond.stderr).not.toContain("A's latencies");
  });

  it("takes A's region from --region and B's from --compare-region", async () => {
    const dir = makeTempDir();
    const slow = writeSlowHar(dir);
    const res = await runCli([
      "--har",
      slow,
      "--region",
      "default",
      "--compare-with",
      HAR,
      "--compare-region",
      "cn",
      "--format",
      "json",
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Note:");
    const { a, b } = JSON.parse(res.stdout) as { a: EmbeddedFlow; b: EmbeddedFlow };
    expect([a.clientRegion, hasGfw(a)]).toEqual(["default", false]);
    expect([b.clientRegion, hasGfw(b)]).toEqual(["cn", true]);
  });

  it("builds the GFW topology with --region cn and prints no note", async () => {
    const dir = makeTempDir();
    const out = join(dir, "report");

    const res = await runCli(["--har", writeSlowHar(dir), "--region", "cn", "--output", out]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Note:");

    const flow = extractFlow(
      readFileSync(join(out, "index.html"), "utf-8")
    ) as unknown as EmbeddedFlow;
    expect(flow.clientRegion).toBe("cn");
    expect(flow.pageAnalyses[0].nodes.map((n) => n.id)).toContain("gfw");
  });

  it("keeps the default topology and prints no note when --region default is explicit", async () => {
    const dir = makeTempDir();
    const res = await runCli([
      "--har",
      writeSlowHar(dir),
      "--region",
      "default",
      "--output",
      join(dir, "report"),
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Note:");

    const flow = extractFlow(
      readFileSync(join(dir, "report", "index.html"), "utf-8")
    ) as unknown as EmbeddedFlow;
    expect(flow.clientRegion).toBe("default");
    expect(flow.pageAnalyses[0].nodes.map((n) => n.id)).not.toContain("gfw");
  });
});

describe("bundleHtml local inlining", () => {
  it("inlines CSS, JS and CSS font assets and removes the assets directory", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "assets"));
    const font = Buffer.from([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]);
    writeFileSync(join(dir, "assets", "f-abc.woff2"), font);
    writeFileSync(
      join(dir, "assets", "x.css"),
      '@font-face{font-family:F;src:url(./f-abc.woff2) format("woff2")}body{color:red}'
    );
    writeFileSync(join(dir, "assets", "x.js"), "console.log('inlined')");
    writeFileSync(
      join(dir, "index.html"),
      `<!doctype html><html><head>
<link
  rel="preload"
  as="font"
  href="./assets/f-abc.woff2"
/>
<script type="module" crossorigin src="./assets/x.js"></script>
<link rel="stylesheet" crossorigin href="./assets/x.css">
</head><body></body></html>`
    );

    bundleHtml(dir);

    const html = readFileSync(join(dir, "index.html"), "utf-8");
    expect(existsSync(join(dir, "assets"))).toBe(false);
    expect(html).toContain(`url(data:font/woff2;base64,${font.toString("base64")})`);
    expect(html).toContain("body{color:red}");
    expect(html).toContain("console.log('inlined')");
    expect(html).not.toContain('<link rel="stylesheet"');
    expect(html).not.toContain("./assets/");
    expect(html).not.toContain("src=");
  });

  it("leaves no network call in the CLI sources", () => {
    const srcDir = join(CLI_ROOT, "src");
    const files = readdirSync(srcDir, { recursive: true, encoding: "utf-8" }).filter((f) =>
      /\.tsx?$/.test(f)
    );
    expect(files).toContain(join("tui", "App.tsx"));
    for (const file of files) {
      expect(readFileSync(join(srcDir, file), "utf-8"), file).not.toMatch(/\bfetch\(/);
    }
  });
});

describe("--bundle end to end (built CLI)", () => {
  it("produces a self-contained index.html with embedded fonts and no external URLs", async () => {
    const out = join(makeTempDir(), "report");
    const res = await runCli([
      "--page",
      "P",
      "--har",
      HAR,
      "--trace",
      TRACE,
      "--output",
      out,
      "--bundle",
    ]);
    expect(res.status, res.stderr).toBe(0);

    const html = readFileSync(join(out, "index.html"), "utf-8");
    // The HAR payload and React's error-decoder string legitimately contain "https://", so check loads, not text.
    const styles = [...html.matchAll(/<style>(.*?)<\/style>/gs)].map((m) => m[1]).join("");
    expect(styles).not.toMatch(/https?:|@import/);
    expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\//);
    expect(html).not.toContain('<link rel="stylesheet"');
    // The third-party catalogue names fonts.googleapis.com; only a URL to it would load fonts.
    expect(html).not.toMatch(/\/\/fonts\.googleapis\.com/);
    expect(html).not.toContain("./assets/");
    // React DOM's resource hoisting queries `link[rel="preload"]`, so look for the tag.
    expect(html).not.toMatch(/<link[^>]*rel="preload"/);
    expect(html).toContain("@font-face");
    expect(html).toContain("data:font/woff2;base64");
    expect(existsSync(join(out, "assets"))).toBe(false);
  });
});

describe("multi-page HAR (built CLI)", async () => {
  interface EmbeddedFlow {
    pages: { name: string }[];
    steps: { title: string }[];
  }

  async function generate(extraArgs: string[]) {
    const dir = makeTempDir();
    const harPath = join(dir, "journey.har");
    writeFileSync(harPath, JSON.stringify(twoPageHar()));
    const out = join(dir, "report");
    const res = await runCli([...extraArgs, "--har", harPath, "--output", out]);
    expect(res.status, res.stderr).toBe(0);
    const flow = extractFlow(
      readFileSync(join(out, "index.html"), "utf-8")
    ) as unknown as EmbeddedFlow;
    return { res, flow, harPath };
  }

  it("expands a HAR with two pages into two flow pages named after their titles", async () => {
    const { res, flow, harPath } = await generate([]);

    expect(flow.pages.map((p) => p.name)).toEqual(["Home", "Checkout"]);
    expect(flow.steps.filter((s) => s.title.startsWith("→ User navigates to ")).length).toBe(1);
    expect(res.stderr).toContain(`Note: ${harPath} contains 2 pages; expanded into 2 flow pages.`);
  });

  it("prefixes an explicit --page name", async () => {
    const { flow } = await generate(["--page", "Shop"]);
    expect(flow.pages.map((p) => p.name)).toEqual(["Shop · Home", "Shop · Checkout"]);
  });

  it("prints no note for a single-page HAR", async () => {
    const res = await runCli(["--har", HAR, "--output", join(makeTempDir(), "out")]);
    expect(res.stderr).not.toContain("expanded into");
  });
});

describe("selecting pages of a multi-page HAR (built CLI)", () => {
  function writeWptHar() {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    return { dir, harPath };
  }

  function pageNames(out: string): string[] {
    const flow = extractFlow(readFileSync(join(out, "index.html"), "utf-8")) as unknown as {
      pages: { name: string }[];
    };
    return flow.pages.map((p) => p.name);
  }

  it("generates only the page selected by id", async () => {
    const { dir, harPath } = writeWptHar();
    const out = join(dir, "report");
    const res = await runCli(["--har", harPath, "--select", "page_2", "--output", out]);
    expect(res.status, res.stderr).toBe(0);
    expect(pageNames(out)).toEqual(["Run 2 · First view"]);
    expect(res.stderr).toContain("expanded into 1 flow page.");
  });

  it("selects several pages with a comma-separated list or a title match", async () => {
    const { dir, harPath } = writeWptHar();
    const byIds = join(dir, "ids");
    expect(
      (await runCli(["--har", harPath, "--select", "page_1_0_1,page_2_0_1", "--output", byIds]))
        .status
    ).toBe(0);
    expect(pageNames(byIds)).toEqual(["Run 1 · First view", "Run 2 · First view"]);

    const byTitle = join(dir, "title");
    expect(
      (await runCli(["--har", harPath, "--select", "Run 1, Repeat", "--output", byTitle])).status
    ).toBe(0);
    expect(pageNames(byTitle)).toEqual(["Run 1 · Repeat view"]);
  });

  it("prints the pages with --list-pages and generates nothing", async () => {
    const { dir, harPath } = writeWptHar();
    const res = await runCli(["--har", harPath, "--list-pages"]);
    expect(res.status, res.stderr).toBe(0);
    for (const id of ["page_1_0_1", "page_1_1_1", "page_2_0_1"]) expect(res.stdout).toContain(id);
    expect(res.stdout).toContain("4 entries");
    expect(readdirSync(dir)).toEqual(["wpt.har"]);
  });

  it("exits 1 listing the available pages when the selection is unknown", async () => {
    const { dir, harPath } = writeWptHar();
    const out = join(dir, "report");
    const res = await runCli(["--har", harPath, "--select", "page_9_9_9", "--output", out]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("No page matches the selection");
    expect(res.stderr).toContain("page_1_1_1");
    expect(existsSync(out)).toBe(false);
  });
});

describe("runs of a WebPageTest HAR (built CLI)", async () => {
  const WPT_RUNS = join(FIXTURES, "wpt-runs.har.fixture.json");

  interface JsonReport {
    flow: {
      pages: { name: string; har: { pages: { id: string }[] } }[];
      pageAnalyses: { runSpread?: Record<string, { min: number; median: number; max: number }> }[];
    };
  }

  async function report(args: string[]) {
    const res = await runCli(["--har", WPT_RUNS, ...args, "--format", "json"]);
    expect(res.status, res.stderr).toBe(0);
    const { flow } = JSON.parse(res.stdout) as JsonReport;
    return { res, flow, ids: flow.pages.map((p) => p.har.pages[0].id) };
  }

  it("keeps the median run of each view by default, named as such, with the spread", async () => {
    const { res, flow, ids } = await report([]);
    expect(ids).toEqual(["page_2_0_1", "page_3_1_1"]);
    expect(flow.pages.map((p) => p.name)).toEqual([
      "Run 2 · First view (median of 3 runs)",
      "Run 3 · Repeat view (median of 3 runs)",
    ]);
    expect(flow.pageAnalyses[0].runSpread?.lcp).toMatchObject({
      min: 2_100,
      median: 2_600,
      max: 5_200,
    });
    expect(res.stderr).toContain("kept the median of 3 runs by LCP");
    expect(res.stderr).toContain("--runs all");
  });

  it("keeps every run with --runs all, and the selected pages with --select alone", async () => {
    expect((await report(["--runs", "all"])).ids).toHaveLength(6);
    const selected = await report(["--select", "First View"]);
    expect(selected.ids).toEqual(["page_1_0_1", "page_2_0_1", "page_3_0_1"]);
    expect(selected.flow.pageAnalyses.every((a) => a.runSpread === undefined)).toBe(true);
  });

  it("keeps one run with --runs N", async () => {
    const { flow, ids } = await report(["--runs", "2"]);
    expect(ids).toEqual(["page_2_0_1", "page_2_1_1"]);
    expect(flow.pages.map((p) => p.name)).toEqual(["Run 2 · First view", "Run 2 · Repeat view"]);
  });

  it("ranks the runs by the metric --runs median:<metric> names", async () => {
    const { res, ids } = await report(["--runs", "median:fcp"]);
    expect(ids).toEqual(["page_1_0_1", "page_3_1_1"]);
    expect(res.stderr).toContain("by FCP");
  });

  it("takes the median of the pages --select keeps", async () => {
    expect((await report(["--select", "First View", "--runs", "median"])).ids).toEqual([
      "page_2_0_1",
    ]);
  });

  it("exits 1 naming the runs when --runs N is not one of them", async () => {
    const res = await runCli(["--har", WPT_RUNS, "--runs", "7", "--format", "json"]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--runs 7: the HAR has runs 1, 2, 3");
  });

  it("reports the run-to-run variance as a finding and in the Markdown metrics", async () => {
    const findings = await runCli(["--har", WPT_RUNS, "--format", "findings"]);
    expect(findings.status, findings.stderr).toBe(0);
    const doc = JSON.parse(findings.stdout) as { pages: { findings: { id: string }[] }[] };
    expect(doc.pages[0].findings.map((f) => f.id)).toContain("run-to-run-variance");

    const md = await runCli(["--har", WPT_RUNS, "--format", "markdown"]);
    expect(md.stdout).toContain("| Metric | Value (min–max of 3 runs) | Rating |");
    expect(md.stdout).toContain("| LCP | 2.6 s (2.1 s–5.2 s) | needs improvement |");
  });

  it("compares the median first view with the median repeat view", async () => {
    const res = await runCli(["--har", WPT_RUNS, "--compare", "--format", "json"]);
    expect(res.status, res.stderr).toBe(0);
    const { a, b } = JSON.parse(res.stdout) as { a: JsonReport["flow"]; b: JsonReport["flow"] };
    expect(a.pages[0].har.pages[0].id).toBe("page_2_0_1");
    expect(b.pages[0].har.pages[0].id).toBe("page_3_1_1");
  });
});

describe("outputTarget", () => {
  const base = { pages: [{ name: "Page 1", har: "a.har" }], output: "", bundle: false };

  it("opens the terminal report without --output when stdout is a terminal", () => {
    expect(outputTarget(base, true)).toEqual({ kind: "tui" });
    expect(outputTarget({ ...base, format: "tui" }, true)).toEqual({ kind: "tui" });
  });

  it("asks for a file or JSON when there is no terminal to draw on", () => {
    expect(() => outputTarget(base, false)).toThrow(
      "The terminal report needs an interactive terminal: pass -o report.html, -o report.json or --format json."
    );
  });

  it("picks the format from the --output path", () => {
    expect(outputTarget({ ...base, output: "r.json" }, true)).toEqual({
      kind: "json",
      path: "r.json",
    });
    expect(outputTarget({ ...base, output: "R.HTML" }, true)).toEqual({
      kind: "html",
      path: "R.HTML",
      singleFile: true,
      bundle: true,
    });
    expect(outputTarget({ ...base, output: "report" }, true)).toEqual({
      kind: "html",
      path: "report",
      singleFile: false,
      bundle: false,
    });
    expect(outputTarget({ ...base, output: "report", bundle: true }, true)).toMatchObject({
      bundle: true,
    });
  });

  it("writes JSON to stdout with --format json and no --output", () => {
    expect(outputTarget({ ...base, format: "json" }, false)).toEqual({ kind: "json" });
  });

  it("writes the findings to stdout, or to a .json --output, with --format findings", () => {
    expect(outputTarget({ ...base, format: "findings" }, false)).toEqual({ kind: "findings" });
    expect(outputTarget({ ...base, format: "findings", output: "f.json" }, true)).toEqual({
      kind: "findings",
      path: "f.json",
    });
    expect(() => outputTarget({ ...base, format: "findings", output: "r.html" }, true)).toThrow(
      "--format findings needs a .json --output path, or no --output to print to stdout"
    );
  });

  it("rejects a --format that contradicts --output", () => {
    expect(() => outputTarget({ ...base, format: "html" }, true)).toThrow(
      "--format html needs -o <dir|file.html>"
    );
    expect(() => outputTarget({ ...base, format: "json", output: "r.html" }, true)).toThrow(
      "--format json needs a .json --output path, or no --output to print to stdout"
    );
    expect(() => outputTarget({ ...base, format: "html", output: "r.json" }, true)).toThrow(
      "--format html needs -o <dir|file.html>"
    );
    expect(() => outputTarget({ ...base, format: "tui", output: "r.html" }, true)).toThrow(
      "--format tui shows the report in the terminal: drop --output"
    );
  });
});

describe("positional files (built CLI)", () => {
  it("analyzes a HAR given without --har", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "page.har");
    writeFileSync(harPath, readFileSync(HAR));
    const res = await runCli([harPath, "--format", "json"]);

    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout).flow.pages[0].har.entries.length).toBeGreaterThan(0);
  });
});

describe("JSON output (built CLI)", () => {
  const pkgVersion = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf-8")).version;

  it("writes the flow, its model version and the htv version to a .json path", async () => {
    const target = join(makeTempDir(), "flow.json");
    const res = await runCli(["--page", "Home", "--har", HAR, "--trace", TRACE, "-o", target]);

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(`Report generated: ${target}`);
    const report = JSON.parse(readFileSync(target, "utf-8"));
    expect(report).toMatchObject({ htvVersion: pkgVersion, kind: "flow" });
    expect(report.flow.version).toBe(FLOW_VERSION);
    expect(report.flow.pages.map((p: { name: string }) => p.name)).toEqual(["Home"]);
    expect(report.flow.pages[0].har.entries.length).toBeGreaterThan(0);
  });

  it("writes both sides of a comparison", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    const target = join(dir, "compare.json");
    const res = await runCli([
      "--har",
      harPath,
      "--select",
      "page_1_0_1,page_1_1_1",
      "--compare",
      "-o",
      target,
    ]);

    expect(res.status, res.stderr).toBe(0);
    const report = JSON.parse(readFileSync(target, "utf-8"));
    expect(report.kind).toBe("comparison");
    expect(report.a.pages[0].name).toBe("Run 1 · First view");
    expect(report.b.pages[0].name).toBe("Run 1 · Repeat view");
    // The repeat view requested the document and a1.js again, and not a2.js.
    const { requestDiff } = report;
    expect(requestDiff.pages).toEqual({ a: "Run 1 · First view", b: "Run 1 · Repeat view" });
    expect(
      requestDiff.pairs.map((p: { match: string; a: { url: string } }) => [p.match, p.a.url])
    ).toEqual(
      expect.arrayContaining([
        ["url", "https://example.com/"],
        ["url", "https://example.com/a1.js"],
      ])
    );
    expect(requestDiff.pairs[0]).toMatchObject({
      a: { method: "GET", status: 200, cache: "network" },
      delta: { startMs: expect.any(Number), durationMs: expect.any(Number) },
      changes: [],
    });
    expect(requestDiff.added).toEqual([]);
    expect(requestDiff.removed.map((r: { url: string }) => r.url)).toEqual([
      "https://example.com/a2.js",
    ]);
  });

  it("prints only the JSON to stdout with --format json, notes going to stderr", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    const res = await runCli(["--har", harPath, "--select", "page_1_1_1", "--format", "json"]);

    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout).flow.pages).toHaveLength(1);
    expect(res.stderr).toContain("Note:");
  });

  it("exits 1 without --output when stdout is not a terminal", async () => {
    const res = await runCli(["--har", HAR]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("The terminal report needs an interactive terminal");
  });
});

describe("findings output (built CLI)", () => {
  const pkgVersion = JSON.parse(readFileSync(join(CLI_ROOT, "package.json"), "utf-8")).version;

  it("prints the findings and the metrics of each page as JSON with --format findings", async () => {
    const res = await runCli(["--har", HAR, "--trace", TRACE, "--format", "findings"]);

    expect(res.status, res.stderr).toBe(0);
    const doc = JSON.parse(res.stdout);
    expect(doc).toMatchObject({ htvVersion: pkgVersion });
    expect(doc.schema).toBe(
      `https://unpkg.com/har-trace-viewer@${pkgVersion}/dist/findings.schema.json`
    );
    expect(Number.isNaN(Date.parse(doc.generatedAt))).toBe(false);
    expect(doc.pages).toHaveLength(1);
    expect(typeof doc.pages[0].metrics.lcp).toBe("number");
    expect(doc.pages[0].findings.length).toBeGreaterThan(0);
    for (const finding of doc.pages[0].findings) {
      expect(finding.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(finding.page).toMatchObject({ index: 0 });
    }
    // Pretty-printed, like --format json.
    expect(res.stdout).toContain('\n  "pages": [');
  });

  it("writes the findings to a .json --output", async () => {
    const target = join(makeTempDir(), "findings.json");
    const res = await runCli(["--har", HAR, "--format", "findings", "-o", target]);

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(`Findings written: ${target}`);
    expect(JSON.parse(readFileSync(target, "utf-8")).pages[0].findings).toBeInstanceOf(Array);
  });

  it("lists both sides of a comparison, each finding naming its side", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    const res = await runCli([
      "--har",
      harPath,
      "--select",
      "page_1_0_1,page_1_1_1",
      "--compare",
      "--format",
      "findings",
    ]);

    expect(res.status, res.stderr).toBe(0);
    const doc = JSON.parse(res.stdout);
    expect(doc.pages.map((p: { side: string; name: string }) => [p.side, p.name])).toEqual([
      ["a", "Run 1 · First view"],
      ["b", "Run 1 · Repeat view"],
    ]);
    for (const page of doc.pages) {
      for (const finding of page.findings) expect(finding.page.side).toBe(page.side);
    }
  });

  it("ships the JSON schema the document points to", () => {
    const shipped = join(CLI_ROOT, "dist", "findings.schema.json");
    expect(existsSync(shipped)).toBe(true);
    expect(JSON.parse(readFileSync(shipped, "utf-8")).$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema"
    );
  });

  it("ships the JSON schema of the flow that --format json prints", () => {
    const shipped = join(CLI_ROOT, "dist", "flow.schema.json");
    expect(existsSync(shipped)).toBe(true);
    expect(JSON.parse(readFileSync(shipped, "utf-8")).$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema"
    );
  });
});

describe("text exports (built CLI)", () => {
  it("prints a Markdown report with --format markdown", async () => {
    const res = await runCli(["--har", HAR, "--trace", TRACE, "--format", "markdown"]);

    expect(res.status, res.stderr).toBe(0);
    const lines = res.stdout.split("\n");
    expect(lines).toContain("### Metrics");
    expect(lines).toContain("| Metric | Value | Rating |");
    expect(lines).toContain("### Hosts");
  });

  it("prints one CSV row per request with --format csv", async () => {
    const res = await runCli(["--har", HAR, "--format", "csv"]);

    expect(res.status, res.stderr).toBe(0);
    const rows = res.stdout.split("\r\n");
    expect(rows[0].startsWith("page,side,url,host,type,method,status,")).toBe(true);
    expect(rows.length).toBeGreaterThan(3);
    expect(rows.at(-1)).toBe("");
  });

  it("prints a Mermaid sequence diagram with --format mermaid", async () => {
    const res = await runCli(["--har", HAR, "--format", "mermaid"]);

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("```mermaid\nsequenceDiagram");
  });

  it("writes the report to a --output file of the format", async () => {
    const dir = makeTempDir();
    const md = join(dir, "report.md");
    const csv = join(dir, "requests.csv");

    expect((await runCli(["--har", HAR, "--format", "markdown", "-o", md])).status).toBe(0);
    expect((await runCli(["--har", HAR, "--format", "csv", "-o", csv])).status).toBe(0);

    expect(readFileSync(md, "utf-8")).toContain("### Metrics");
    expect(readFileSync(csv, "utf-8")).toContain("page,side,url");
  });

  it("picks the format from a .md or .csv --output alone", async () => {
    const target = join(makeTempDir(), "requests.csv");
    const res = await runCli(["--har", HAR, "-o", target]);

    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(target, "utf-8")).toContain("page,side,url");
  });

  it("opens a comparison with its table and marks the side in the CSV", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    const args = ["--har", harPath, "--select", "page_1_0_1,page_1_1_1", "--compare"];

    const md = await runCli([...args, "--format", "markdown"]);
    expect(md.status, md.stderr).toBe(0);
    const lines = md.stdout.split("\n");
    expect(lines).toContain("## Comparison");
    expect(lines).toContain("| Metric | A | B | Delta | Rating |");
    expect(lines).toContain("## Requests A vs B");
    expect(lines).toContain("2 paired · 0 added in B · 1 removed from A");
    expect(lines).toContain("| Removed from A | Type | Start | Time | Size |");

    const csv = await runCli([...args, "--format", "csv"]);
    expect(csv.status, csv.stderr).toBe(0);
    const sides = new Set(
      csv.stdout
        .split("\r\n")
        .slice(1, -1)
        .map((r) => r.match(/,(a|b),/)?.[1])
    );
    expect(sides).toEqual(new Set(["a", "b"]));
  });

  it("rejects an --output of another type", async () => {
    const res = await runCli(["--har", HAR, "--format", "csv", "-o", "report.md"]);

    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--format csv needs a .csv --output path");
  });
});

describe("outputTarget — text formats", () => {
  const base = { pages: [{ name: "Page 1", har: "a.har" }], output: "", bundle: false };

  it("prints to stdout without --output, even without a terminal", () => {
    expect(outputTarget({ ...base, format: "markdown" }, false)).toEqual({ kind: "markdown" });
    expect(outputTarget({ ...base, format: "csv" }, false)).toEqual({ kind: "csv" });
    expect(outputTarget({ ...base, format: "mermaid" }, true)).toEqual({ kind: "mermaid" });
  });

  it("infers markdown and csv from the --output extension", () => {
    expect(outputTarget({ ...base, output: "r.md" }, true)).toEqual({
      kind: "markdown",
      path: "r.md",
    });
    expect(outputTarget({ ...base, output: "r.CSV" }, true)).toEqual({
      kind: "csv",
      path: "r.CSV",
    });
  });
});

describe("validateArgs — comparison", () => {
  const base = { pages: [{ name: "Page 1", har: "a.har" }], output: "out", bundle: false };

  it("accepts --compare or --compare-with on their own", () => {
    expect(validateArgs({ ...base, compare: true })).toBeNull();
    expect(validateArgs({ ...base, compareWith: { har: "b.har" } })).toBeNull();
  });

  it("rejects --compare together with --compare-with", () => {
    expect(validateArgs({ ...base, compare: true, compareWith: { har: "b.har" } })).toBe(
      "Use either --compare or --compare-with, not both"
    );
  });

  it("takes --compare-region with either comparison, and rejects it without one", () => {
    expect(validateArgs({ ...base, compare: true, compareRegion: "cn" })).toBeNull();
    expect(
      validateArgs({ ...base, compareWith: { har: "b.har" }, compareRegion: "cn" })
    ).toBeNull();
    expect(validateArgs({ ...base, compareRegion: "cn" })).toBe(
      "--compare-region needs --compare or --compare-with"
    );
  });

  it("rejects --compare-trace or --compare-select without --compare-with", () => {
    expect(validateArgs({ ...base, compareWith: { har: "", trace: "b.json" } })).toBe(
      "--compare-trace and --compare-select need --compare-with"
    );
  });
});

describe("comparison reports (built CLI)", () => {
  interface EmbeddedFlow {
    pages: { name: string }[];
    steps: { kind: string }[];
  }

  function writeWptHar() {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    return { dir, harPath };
  }

  function readReport(out: string) {
    const html = readFileSync(join(out, "index.html"), "utf-8");
    return {
      a: extractFlow(html) as unknown as EmbeddedFlow,
      b: extractCompare(html) as unknown as EmbeddedFlow | null,
    };
  }

  it("embeds no second flow without a comparison flag", async () => {
    const out = join(makeTempDir(), "out");
    expect((await runCli(["--har", HAR, "--output", out])).status).toBe(0);
    expect(readReport(out).b).toBeNull();
  });

  it("--compare turns a flow of exactly two pages into A and B", async () => {
    const { dir, harPath } = writeWptHar();
    const out = join(dir, "report");

    const res = await runCli([
      "--har",
      harPath,
      "--select",
      "page_1_0_1,page_1_1_1",
      "--compare",
      "--output",
      out,
    ]);

    expect(res.status, res.stderr).toBe(0);
    const { a, b } = readReport(out);
    expect(a.pages.map((p) => p.name)).toEqual(["Run 1 · First view"]);
    expect(b?.pages.map((p) => p.name)).toEqual(["Run 1 · Repeat view"]);
    expect(b?.steps.every((s) => s.kind !== "transition")).toBe(true);
  });

  it("--compare exits 1 unless the flow has exactly two pages", async () => {
    const { dir, harPath } = writeWptHar();
    const out = join(dir, "report");

    const res = await runCli(["--har", harPath, "--runs", "all", "--compare", "--output", out]);

    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--compare needs exactly two pages; got 3");
    expect(existsSync(out)).toBe(false);
  });

  it("--compare-with builds the second flow from another HAR, its trace and selection", async () => {
    const { dir, harPath } = writeWptHar();
    const out = join(dir, "report");

    const res = await runCli([
      "--page",
      "Live",
      "--har",
      HAR,
      "--trace",
      TRACE,
      "--compare-with",
      harPath,
      "--compare-select",
      "page_1_1_1",
      "--compare-trace",
      TRACE,
      "--output",
      out,
      "--bundle",
    ]);

    expect(res.status, res.stderr).toBe(0);
    const { a, b } = readReport(out);
    expect(a.pages.map((p) => p.name)).toEqual(["Live"]);
    expect(b?.pages.map((p) => p.name)).toEqual(["Run 1 · Repeat view"]);
    expect(b?.steps.map((s) => s.kind)).toContain("lcp");
  });

  it("--compare-with names a single-page HAR after its file", async () => {
    const dir = makeTempDir();
    const other = join(dir, "warm-cache.har");
    writeFileSync(other, readFileSync(HAR));
    const out = join(dir, "report");

    expect((await runCli(["--har", HAR, "--compare-with", other, "--output", out])).status).toBe(0);
    expect(readReport(out).b?.pages.map((p) => p.name)).toEqual(["warm-cache"]);
  });

  it("--compare-with exits 1 when a side has several pages", async () => {
    const { dir, harPath } = writeWptHar();
    const res = await runCli(["--har", HAR, "--compare-with", harPath, "--output", join(dir, "r")]);

    expect(res.status).toBe(1);
    expect(res.stderr).toContain("--compare-with needs one page on each side; B has 3");
  });
});

describe("budgets and --fail-on: arguments", () => {
  const base = { pages: [{ name: "Page 1", har: "a.har" }], output: "", bundle: false };

  it("collects every --budget, repeated or comma-separated, with --fail-on and --budget-strict", () => {
    const args = parseArgs([
      "a.har",
      "--budget",
      "lcp=2.5s,transfer=1mb",
      "--budget",
      "requests=80",
      "--fail-on",
      "warning",
      "--budget-strict",
    ]);
    expect(args).toMatchObject({
      budgets: [
        { metric: "lcp", limit: 2500 },
        { metric: "transfer", limit: 1_000_000 },
        { metric: "requests", limit: 80 },
      ],
      failOn: "warning",
      budgetStrict: true,
    });
  });

  it("rejects an unknown --budget metric and an unknown --fail-on", () => {
    expect(() => parseArgs(["a.har", "--budget", "speed=1"])).toThrow(
      /Unknown --budget metric "speed"/
    );
    expect(() => parseArgs(["a.har", "--fail-on", "info"])).toThrow(/Invalid --fail-on "info"/);
  });

  it("prints the check result instead of opening the terminal report", () => {
    const budgets = [{ metric: "lcp" as const, limit: 2500 }];
    expect(outputTarget({ ...base, budgets }, false)).toEqual({ kind: "check" });
    expect(outputTarget({ ...base, failOn: "critical" }, true)).toEqual({ kind: "check" });
    expect(outputTarget({ ...base, budgets, format: "json" }, false)).toEqual({ kind: "json" });
    expect(() => outputTarget({ ...base, budgets, format: "tui" }, true)).toThrow(
      "--budget and --fail-on print a check result instead of the terminal report: drop --format tui"
    );
  });
});

describe("budgets and --fail-on (built CLI)", () => {
  it("exits 0 and prints the check result to stdout when every budget passes", async () => {
    const res = await runCli([
      "--har",
      HAR,
      "--trace",
      TRACE,
      "--budget",
      "lcp=60s,requests=100000,cdn-hit-ratio=0%",
    ]);

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toMatch(/pass\s+Page 1\s+lcp\s+\d+ ms\s+<= 60000 ms/);
    expect(res.stdout).toMatch(/pass\s+Page 1\s+cdn-hit-ratio\s+[\d.]+%\s+>= 0\.0%/);
    expect(res.stdout).toContain("All checks passed.");
  });

  it("exits 2 when a budget fails, still writing the report", async () => {
    const target = join(makeTempDir(), "report.html");
    const res = await runCli(["--har", HAR, "--budget", "requests=1", "-o", target]);

    expect(res.status, res.stderr).toBe(2);
    expect(existsSync(target)).toBe(true);
    expect(res.stdout).toContain(`Report generated: ${target}`);
    expect(res.stderr).toMatch(/FAIL\s+Page 1\s+requests\s+\d+\s+<= 1/);
    expect(res.stderr).toContain("Checks failed: 1 of 1 budgets failed.");
  });

  it("exits 1 listing the valid metrics for an unknown --budget metric", async () => {
    const res = await runCli(["--har", HAR, "--budget", "speed=100"]);

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Unknown --budget metric "speed"');
    expect(res.stderr).toContain("ttfb, server-wait, fcp, lcp");
  });

  it("keeps stdout pure JSON with --format json, the check going to stderr", async () => {
    const res = await runCli(["--har", HAR, "--format", "json", "--budget", "requests=1"]);

    expect(res.status).toBe(2);
    expect(JSON.parse(res.stdout).kind).toBe("flow");
    expect(res.stderr).toContain("Budgets:");
  });

  it("passes a metric the recording lacks, unless --budget-strict", async () => {
    const lenient = await runCli(["--har", HAR, "--budget", "lcp=2500"]);
    expect(lenient.status, lenient.stderr).toBe(0);
    expect(lenient.stdout).toMatch(/pass\s+Page 1\s+lcp\s+n\/a/);

    const strict = await runCli(["--har", HAR, "--budget", "lcp=2500", "--budget-strict"]);
    expect(strict.status).toBe(2);
    expect(strict.stdout).toMatch(/FAIL\s+Page 1\s+lcp\s+n\/a/);
  });

  it("exits 2 with --fail-on when a recommendation reaches the severity, 0 otherwise", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "firefox.har");
    writeFileSync(harPath, JSON.stringify(firefoxHar()));

    const warning = await runCli([harPath, "--fail-on", "warning"]);
    expect(warning.status, warning.stderr).toBe(2);
    expect(warning.stdout).toMatch(/FAIL\s+Page 1\s+warning\s+cache: /);

    const critical = await runCli([harPath, "--fail-on", "critical"]);
    expect(critical.status, critical.stderr).toBe(0);
    expect(critical.stdout).toContain("no critical findings");
  });

  it("checks both sides of a comparison", async () => {
    const dir = makeTempDir();
    const harPath = join(dir, "wpt.har");
    writeFileSync(harPath, JSON.stringify(wptHar()));
    const res = await runCli([
      "--har",
      harPath,
      "--select",
      "page_1_0_1,page_1_1_1",
      "--compare",
      "--budget",
      "requests=100000",
    ]);

    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("A: Run 1 · First view");
    expect(res.stdout).toContain("B: Run 1 · Repeat view");
  });

  it("leaves the exit code and output alone without --budget or --fail-on", async () => {
    const res = await runCli(["--har", HAR, "--format", "json"]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Budgets:");
  });
});
