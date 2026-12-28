import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parseHarJson, parseHarPagesJson } from "../src/parsers/har-parser.js";
import { parseTraceJson } from "../src/parsers/trace-parser.js";
import {
  CLIENT_REGIONS,
  FLOW_VERSION,
  generateFlow,
  isClientRegion,
} from "../src/steps/step-generator.js";
import { firefoxHar } from "./helpers/firefox-har.js";
import { wptHar } from "./helpers/wpt-har.js";
import { secretHar, secretTrace } from "./helpers/secret-har.js";
import type { Flow } from "../src/types.js";

// schema/flow.schema.json against the flows this version writes. The stored flows of older
// versions, once upgraded, are validated in flow-migrations.test.ts.
const dir = fileURLToPath(new URL(".", import.meta.url));
const fixture = (name: string) => readFileSync(join(dir, "fixtures", name), "utf8");

const schema = JSON.parse(readFileSync(join(dir, "..", "schema", "flow.schema.json"), "utf8")) as {
  $id: string;
  properties: { version: { const: number } };
  $defs: { clientRegion: { enum: string[] } };
};
const validate = new Ajv2020({ allErrors: true }).compile(schema);

// A flow as `--format json` writes it and a report embeds it: through JSON.
const stored = (flow: Flow): unknown => JSON.parse(JSON.stringify(flow));

function expectValid(flow: Flow) {
  expect(validate(stored(flow)), JSON.stringify(validate.errors, null, 2)).toBe(true);
}

const chromeHar = () => parseHarJson(fixture("webperf-snippets.har.fixture.json"));

describe("flow schema", () => {
  it("is published under the name of its file", () => {
    expect(schema.$id).toMatch(/\/flow\.schema\.json$/);
  });

  it("describes the current version, in the regions htv draws", () => {
    expect(schema.properties.version.const).toBe(FLOW_VERSION);
    expect(schema.$defs.clientRegion.enum).toEqual(CLIENT_REGIONS);
    expect(schema.$defs.clientRegion.enum.every(isClientRegion)).toBe(true);
    expect(isClientRegion("eu")).toBe(false);
  });

  it("accepts a Chrome HAR with its trace", () => {
    const trace = parseTraceJson(fixture("webperf-snippets-render.trace.fixture.json"));

    expectValid(generateFlow([{ name: "Home", har: chromeHar(), trace }]));
  });

  it("accepts a journey of several pages, drawn behind the Great Firewall", () => {
    const flow = generateFlow(
      [
        { name: "Home", har: chromeHar() },
        { name: "Shop", har: parseHarJson(fixture("multi-cdn.har.fixture.json")) },
        { name: "Redirected", har: parseHarJson(fixture("redirect-iframe.har.fixture.json")) },
      ],
      { clientRegion: "cn" }
    );

    expect(flow.pageAnalyses[1].thirdPartyClusters.length).toBeGreaterThan(0);
    expectValid(flow);
  });

  it("accepts a region hint", () => {
    const flow = generateFlow([{ name: "Home", har: chromeHar() }]);
    flow.hints = { suggestedClientRegion: { region: "cn", reason: "TTFB 900 ms" } };

    expectValid(flow);
  });

  it("accepts a Firefox HAR, without priorities, initiators or connection ids", () => {
    expectValid(
      generateFlow([{ name: "Firefox", har: parseHarJson(JSON.stringify(firefoxHar())) }])
    );
  });

  it("accepts WebPageTest views, with inferred cache hits and the spread of the runs", () => {
    const pages = parseHarPagesJson(fixture("wpt-first-repeat.har.fixture.json"));
    const flow = generateFlow(pages.map((har, i) => ({ name: `View ${i + 1}`, har })));
    flow.pageAnalyses[0].runSpread = { ttfb: { min: 80, median: 90, max: 120, p75: 100, runs: 3 } };

    expect(flow.pages.some((page) => (page.har.inferredCacheHits?.length ?? 0) > 0)).toBe(true);
    expectValid(flow);
    expectValid(generateFlow([{ name: "WPT", har: parseHarJson(JSON.stringify(wptHar())) }]));
  });

  it("accepts a recording whose secrets were masked as it was read", () => {
    const har = parseHarJson(JSON.stringify(secretHar()));
    const trace = parseTraceJson(JSON.stringify(secretTrace()));

    expectValid(generateFlow([{ name: "Secrets", har, trace }]));
  });

  it("rejects a flow without a version, and a property it does not know", () => {
    const flow = stored(generateFlow([{ name: "Home", har: chromeHar() }])) as Record<
      string,
      unknown
    >;

    expect(validate({ ...flow, version: undefined })).toBe(false);
    expect(validate({ ...flow, findings: [] })).toBe(false);
  });

  it("rejects an entry with a property it does not know", () => {
    const flow = stored(generateFlow([{ name: "Home", har: chromeHar() }])) as Flow;
    (flow.pages[0].har.entries[0] as unknown as Record<string, unknown>).body = "<html>";

    expect(validate(flow)).toBe(false);
  });
});
