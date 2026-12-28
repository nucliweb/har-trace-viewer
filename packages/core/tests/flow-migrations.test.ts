import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { FLOW_VERSION } from "../src/steps/flow.js";
import {
  FLOW_MIGRATIONS,
  FlowVersionError,
  MIN_FLOW_VERSION,
  normalizeFlow,
} from "../src/steps/flow-migrations.js";
import { maskSecrets } from "../src/analysis/secret-rules.js";
import type { Flow } from "../src/types.js";

// Stored flows, one per version this version reads, written by scripts/gen-flow-fixtures.mjs with
// the generator of the last release that wrote each version, from the same synthetic journey:
// "Home" (with a trace) and "Product". Its URLs carry SECRET, which version 9 masks as it reads.
// flow-v0 (before versioning) and flow-v2 are flows of versions no longer read.
const fixtures = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");
const SECRET = "synthetic-secret-0123456789";

const loadStoredFlow = (name: string): Flow =>
  JSON.parse(readFileSync(join(fixtures, `${name}.fixture.json`), "utf8")) as Flow;

const schema = JSON.parse(
  readFileSync(join(fixtures, "..", "..", "schema", "flow.schema.json"), "utf8")
) as object;
const validate = new Ajv2020({ allErrors: true }).compile(schema);

const READABLE_VERSIONS = Array.from(
  { length: FLOW_VERSION - MIN_FLOW_VERSION + 1 },
  (_, i) => MIN_FLOW_VERSION + i
);

// What reading a stored flow masks: every flow read is masked as version 9 masks recordings.
const masked = <T>(value: T): T => maskSecrets(structuredClone(value));

function rejection(read: () => unknown): FlowVersionError {
  try {
    read();
  } catch (error) {
    expect(error).toBeInstanceOf(FlowVersionError);
    return error as FlowVersionError;
  }
  throw new Error("the flow was read");
}

describe("the migration chain", () => {
  it("has one step per version, in order, from the oldest readable version to the current one", () => {
    expect(FLOW_MIGRATIONS.map((step) => step.from)).toEqual(READABLE_VERSIONS.slice(0, -1));
  });

  it("has a stored flow for every readable version", () => {
    const stored = readdirSync(fixtures)
      .map((file) => /^flow-v(\d+)\.fixture\.json$/.exec(file)?.[1])
      .filter((version) => version !== undefined)
      .map(Number)
      .filter((version) => version >= MIN_FLOW_VERSION)
      .sort((a, b) => a - b);

    expect(stored).toEqual(READABLE_VERSIONS);
  });
});

describe.each(READABLE_VERSIONS)("normalizeFlow — a stored version-%i flow", (version) => {
  const name = `flow-v${version}`;

  it("is the version its fixture names", () => {
    expect(loadStoredFlow(name).version).toBe(version);
  });

  it("upgrades to a current flow the flow schema accepts", () => {
    const normalized = normalizeFlow(loadStoredFlow(name));

    expect(normalized.version).toBe(FLOW_VERSION);
    expect(validate(normalized), JSON.stringify(validate.errors, null, 2)).toBe(true);
  });

  it("keeps every report it carries as stored, recomputing none", () => {
    const stored = loadStoredFlow(name);

    const normalized = normalizeFlow(stored);

    expect(normalized.pageAnalyses).toEqual(masked(stored.pageAnalyses));
    expect(normalized.pageAnalyses[0].mainThreadReport).toBeDefined();
    expect(normalized.pageAnalyses[1].mainThreadReport).toBeUndefined();
  });

  it("keeps its steps, its pages and their entries", () => {
    const stored = loadStoredFlow(name);

    const normalized = normalizeFlow(stored);

    expect(normalized.steps).toEqual(masked(stored.steps));
    expect(normalized.pages).toEqual(masked(stored.pages));
    expect(normalized.clientRegion).toBe(stored.clientRegion);
    expect(normalized.hints).toEqual(stored.hints);
  });

  it("masks the secrets of the recording, and leaves the stored flow as it was", () => {
    const stored = loadStoredFlow(name);
    const before = JSON.stringify(stored);

    const normalized = normalizeFlow(stored);

    expect(JSON.stringify(normalized)).not.toContain(SECRET);
    expect(JSON.stringify(stored)).toBe(before);
  });
});

describe("normalizeFlow — what older versions never kept", () => {
  it("leaves out the headers and compressed sizes a version-7 recording did not keep", () => {
    const entries = normalizeFlow(loadStoredFlow("flow-v7")).pages.flatMap((p) => p.har.entries);

    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry).not.toHaveProperty("headers");
      expect(entry).not.toHaveProperty("encodedBodySize");
    }
  });

  it("carries the headers of a version-8 recording on", () => {
    const entries = normalizeFlow(loadStoredFlow("flow-v8")).pages.flatMap((p) => p.har.entries);

    expect(entries.every((entry) => entry.headers !== undefined)).toBe(true);
  });

  it("masks the secrets a version-8 flow kept in its URLs", () => {
    const stored = loadStoredFlow("flow-v8");
    expect(JSON.stringify(stored)).toContain(SECRET);

    const urls = normalizeFlow(stored).pages.flatMap((p) => p.har.entries.map((e) => e.url));

    expect(urls).toContain("https://api.shop.example/v1/cart?token=[redacted]");
  });
});

describe("normalizeFlow — versions it does not read", () => {
  it("rejects a flow written by a newer version, naming both versions", () => {
    const newer = { ...loadStoredFlow(`flow-v${FLOW_VERSION}`), version: FLOW_VERSION + 1 };

    const error = rejection(() => normalizeFlow(newer));

    expect(error.code).toBe("flow-too-new");
    expect(error.found).toBe(FLOW_VERSION + 1);
    expect(error.supported).toBe(FLOW_VERSION);
    expect(error.minimum).toBe(MIN_FLOW_VERSION);
    expect(error.message).toBe(
      `Flow version ${FLOW_VERSION + 1} comes from a newer htv; this one reads versions ${MIN_FLOW_VERSION} to ${FLOW_VERSION}. Open it with a newer htv, or regenerate the report from the HAR.`
    );
  });

  it.each([
    ["a version-6 flow", { ...loadStoredFlow("flow-v7"), version: 6 }, 6],
    ["the stored version-2 flow", loadStoredFlow("flow-v2"), 2],
    ["the stored flow written before versioning, as version 0", loadStoredFlow("flow-v0"), 0],
  ])("rejects %s, saying to regenerate it", (_name, stored, found) => {
    const error = rejection(() => normalizeFlow(stored));

    expect(error.code).toBe("flow-too-old");
    expect(error.found).toBe(found);
    expect(error.minimum).toBe(MIN_FLOW_VERSION);
    expect(error.message).toBe(
      `Flow version ${found} comes from an older htv; this one reads versions ${MIN_FLOW_VERSION} to ${FLOW_VERSION}. Regenerate the report from the HAR.`
    );
  });
});
