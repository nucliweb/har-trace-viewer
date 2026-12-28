import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { parseHarJson } from "../src/parsers/har-parser.js";
import { pageDocument } from "../src/parsers/har-parser.js";
import { generateFlow } from "../src/steps/step-generator.js";
import { normalizeFlow } from "../src/steps/flow-migrations.js";
import { summarizeFlowMetrics } from "../src/analysis/metrics-summary.js";
import { harRequestTiming } from "../src/analysis/render-timing.js";
import { requestTiming } from "../src/utils/request-timing.js";
import type { Flow } from "../src/types.js";
import { makeEntry, makeHar } from "./helpers/synthetic-har.js";

const dir = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");

// Every page of every fixture: the TTFB metric and the "ttfb" step carry the same moment,
// the one the single function computes from the document's timing.
function expectAgreement(flow: Flow, label: string) {
  const metrics = summarizeFlowMetrics(flow);
  expect(metrics.length).toBeGreaterThan(0);
  flow.pages.forEach((page, index) => {
    const document = pageDocument(page.har);
    if (!document) return;
    const { firstByteAtMs } = requestTiming(document);
    const step = flow.steps.find((s) => s.pageIndex === index && s.kind === "ttfb");
    expect(step?.timestamp, `${label} page ${index}: step`).toBe(firstByteAtMs);
    expect(metrics[index].ttfb, `${label} page ${index}: metric`).toBe(firstByteAtMs);
    expect(metrics[index].serverWait, `${label} page ${index}: wait`).toBe(document.timing.wait);
  });
}

describe("the document's first byte, in the existing fixtures", () => {
  const hars = readdirSync(dir).filter((name) => name.endsWith(".har.fixture.json"));

  it("finds the HAR fixtures", () => {
    expect(hars.length).toBeGreaterThanOrEqual(7);
  });

  it.each(hars)("agrees between the metric, the step and the function: %s", (name) => {
    const har = parseHarJson(readFileSync(join(dir, name), "utf8"));
    expectAgreement(generateFlow([{ name, har }]), name);
  });

  // A stored flow of every version that is still read: the metric computed from its HAR is the
  // moment its "ttfb" step was written with.
  it.each(["flow-v7", "flow-v8", "flow-v9"])("agrees in the stored flow %s", (name) => {
    const stored = JSON.parse(readFileSync(join(dir, `${name}.fixture.json`), "utf8")) as Flow;
    expectAgreement(normalizeFlow(stored), name);
  });
});

describe("requestTiming", () => {
  const entry = makeEntry({
    startTime: 100,
    timing: { blocked: 5, dns: 10, connect: 30, ssl: 20, send: 2, wait: 40, receive: 9 },
    ttfb: 40,
  });

  it("sends the request once the connection is up, counting TLS inside connect", () => {
    expect(requestTiming(entry)).toEqual({ requestedAtMs: 145, firstByteAtMs: 187 });
  });

  it("is the one source of the render report's request timing", () => {
    expect(harRequestTiming(entry)).toMatchObject({ requestedAtMs: 145, respondedAtMs: 187 });
  });

  it("counts a phase the HAR leaves out as no time", () => {
    const reused = makeEntry({
      startTime: 10,
      timing: { blocked: 0, dns: 0, connect: 0, ssl: 0, send: 1, wait: 4, receive: 1 },
    });
    expect(requestTiming(reused)).toEqual({ requestedAtMs: 10, firstByteAtMs: 15 });
  });

  it("reads the server wait from the timing, which the parser also copies into ttfb", () => {
    const har = parseHarJson(readFileSync(join(dir, "webperf-snippets.har.fixture.json"), "utf8"));
    expect(har.entries.every((e) => e.ttfb === e.timing.wait)).toBe(true);
  });

  it("follows the document of a synthetic page", () => {
    const har = makeHar([]);
    expect(requestTiming(har.documentEntry).firstByteAtMs).toBe(0 + 0 + 10 + 20 + 1 + 50);
  });
});
