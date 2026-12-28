#!/usr/bin/env node
// Writes the stored flows the migration tests upgrade: tests/fixtures/flow-v<N>.fixture.json, one
// per flow version this version of htv reads. Each one is written by the generator of the last
// release that wrote that version, from the same small synthetic recording: a two-page journey
// (a redirect, a CDN hit, browser-cache hits, a third party, a 404, a request with a secret in
// its URL and headers) with a synthetic trace on the first page.
//
// The release's core sources are read with `git archive`, so the tags must be at hand. Core has
// no build step and imports its own files with ".js" specifiers that name ".ts" files: a resolve
// hook maps them, as in bench.mjs.
//
// Usage (from the repository root):
//   node --experimental-transform-types packages/core/scripts/gen-flow-fixtures.mjs [version...]
//
// When FLOW_VERSION is bumped, add the release that last wrote the previous version to WRITERS
// (or keep it) and the new version with the release that first writes it, then run this.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { generateTrace } from "./gen-large-trace.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const fixtures = join(here, "..", "tests", "fixtures");

// The release whose generator writes each version's fixture: the last one that wrote it.
const WRITERS = { 7: "v0.19.0", 8: "v0.20.0", 9: "v0.28.0" };

// A secret the recording carries in a URL: version 9 and later mask it as the HAR is read.
const SECRET = "synthetic-secret-0123456789";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error?.code === "ERR_MODULE_NOT_FOUND" && specifier.endsWith(".js")) {
        return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      }
      throw error;
    }
  },
});

// ── The synthetic recording ───────────────────────────────────────────────────

const START = Date.parse("2026-06-01T10:00:00.000Z");

const header = (name, value) => ({ name, value });

// One HAR entry: `at` and `time` in ms from the page start, sizes in bytes.
function entry(pageref, at, { url, status = 200, type, mime, size, transfer, ...rest }) {
  const {
    time = 40,
    priority = "High",
    protocol = "h2",
    connection = "1",
    initiator = { type: "parser", url: "https://www.shop.example/" },
    requestHeaders = [],
    responseHeaders = [],
    fromCache,
    redirectURL = "",
    // The first request over its connection pays the lookup and the handshakes.
    newConnection = false,
  } = rest;
  const wait = Math.round(time * 0.6);
  const receive = time - wait - 2;
  const setup = newConnection
    ? { dns: 18, connect: 42, ssl: 24 } // the HAR counts TLS inside connect
    : { dns: -1, connect: -1, ssl: -1 };
  return {
    _initiator: initiator,
    _priority: priority,
    _resourceType: type,
    ...(fromCache ? { _fromCache: fromCache } : {}),
    cache: {},
    connection,
    _connectionId: connection,
    pageref,
    request: {
      method: "GET",
      url,
      httpVersion: protocol,
      headers: requestHeaders,
      queryString: [],
      cookies: [],
      headersSize: -1,
      bodySize: 0,
    },
    response: {
      status,
      statusText: "",
      httpVersion: protocol,
      headers: responseHeaders,
      cookies: [],
      content: { size, mimeType: mime },
      redirectURL,
      headersSize: -1,
      bodySize: fromCache ? 0 : transfer,
      _transferSize: fromCache ? 0 : transfer,
    },
    serverIPAddress: "198.51.100.7",
    startedDateTime: new Date(START + at).toISOString(),
    time: time + (newConnection ? setup.dns + setup.connect : 0),
    timings: { blocked: 1, ...setup, send: 1, wait, receive },
  };
}

function har(page, onContentLoad, onLoad, entries) {
  return {
    log: {
      version: "1.2",
      creator: { name: "htv synthetic fixture", version: "1" },
      pages: [
        {
          startedDateTime: new Date(START).toISOString(),
          id: page.id,
          title: page.url,
          pageTimings: { onContentLoad, onLoad },
        },
      ],
      entries: entries.map(([at, fields]) => entry(page.id, at, fields)),
    },
  };
}

const cdnHit = [header("server", "cloudflare"), header("cf-cache-status", "HIT")];
const longLived = header("cache-control", "public, max-age=31536000, immutable");

const home = har({ id: "page_1", url: "https://www.shop.example/" }, 420, 980, [
  [
    0,
    {
      url: "http://shop.example/",
      status: 301,
      type: "document",
      mime: "text/html",
      size: 0,
      transfer: 300,
      priority: "VeryHigh",
      protocol: "http/1.1",
      connection: "0",
      newConnection: true,
      initiator: { type: "other" },
      redirectURL: "https://www.shop.example/",
      responseHeaders: [header("location", "https://www.shop.example/")],
    },
  ],
  [
    60,
    {
      url: "https://www.shop.example/",
      type: "document",
      mime: "text/html",
      size: 32000,
      transfer: 8200,
      time: 160,
      priority: "VeryHigh",
      protocol: "h3",
      newConnection: true,
      initiator: { type: "other" },
      requestHeaders: [header("cookie", "sid=abcdef0123456789")],
      responseHeaders: [
        header("server", "cloudflare"),
        header("cf-ray", "8f1c2b3a4d5e6f70-FRA"),
        header("cf-cache-status", "DYNAMIC"),
        header("cache-control", "private, max-age=0"),
        header("content-encoding", "br"),
        header("set-cookie", "sid=abcdef0123456789; Secure; HttpOnly"),
        header("server-timing", 'db;dur=42;desc="Database"'),
      ],
    },
  ],
  [
    230,
    {
      url: "https://www.shop.example/css/main.css",
      type: "stylesheet",
      mime: "text/css",
      size: 24000,
      transfer: 5200,
      priority: "VeryHigh",
      responseHeaders: [...cdnHit, longLived, header("content-encoding", "br")],
    },
  ],
  [
    235,
    {
      url: "https://www.shop.example/js/app.js",
      type: "script",
      mime: "application/javascript",
      size: 90000,
      transfer: 31000,
      time: 90,
      responseHeaders: [...cdnHit, longLived, header("content-encoding", "gzip")],
    },
  ],
  [
    240,
    {
      url: "https://www.shop.example/fonts/inter.woff2",
      type: "font",
      mime: "font/woff2",
      size: 21000,
      transfer: 0,
      time: 2,
      fromCache: "memory",
      responseHeaders: [longLived],
    },
  ],
  [
    330,
    {
      url: "https://www.shop.example/img/hero.jpg",
      type: "image",
      mime: "image/jpeg",
      size: 140000,
      transfer: 140300,
      time: 180,
      priority: "Low",
      responseHeaders: [...cdnHit, longLived],
    },
  ],
  [
    360,
    {
      url: "https://cdn.analytics.example/tag.js",
      type: "script",
      mime: "application/javascript",
      size: 50000,
      transfer: 17000,
      time: 120,
      priority: "Low",
      connection: "2",
      newConnection: true,
      initiator: { type: "script", url: "https://www.shop.example/js/app.js" },
      responseHeaders: [header("cache-control", "public, max-age=3600")],
    },
  ],
  [
    400,
    {
      url: "https://www.shop.example/img/missing.png",
      status: 404,
      type: "image",
      mime: "text/html",
      size: 500,
      transfer: 700,
      priority: "Low",
    },
  ],
  [
    700,
    {
      url: `https://api.shop.example/v1/cart?token=${SECRET}`,
      type: "fetch",
      mime: "application/json",
      size: 1200,
      transfer: 900,
      connection: "3",
      newConnection: true,
      initiator: { type: "script", url: "https://www.shop.example/js/app.js" },
      requestHeaders: [header("authorization", `Bearer ${SECRET}`)],
      responseHeaders: [header("cache-control", "no-store")],
    },
  ],
]);

const product = har({ id: "page_2", url: "https://www.shop.example/product/42" }, 300, 760, [
  [
    0,
    {
      url: "https://www.shop.example/product/42",
      type: "document",
      mime: "text/html",
      size: 28000,
      transfer: 7600,
      time: 140,
      priority: "VeryHigh",
      protocol: "h3",
      initiator: { type: "other" },
      responseHeaders: [
        header("server", "cloudflare"),
        header("cf-cache-status", "MISS"),
        header("cache-control", "public, max-age=60"),
        header("content-encoding", "br"),
      ],
    },
  ],
  [
    160,
    {
      url: "https://www.shop.example/css/main.css",
      type: "stylesheet",
      mime: "text/css",
      size: 24000,
      transfer: 0,
      time: 3,
      priority: "VeryHigh",
      fromCache: "disk",
      responseHeaders: [...cdnHit, longLived, header("content-encoding", "br")],
    },
  ],
  [
    210,
    {
      url: "https://www.shop.example/img/product-42.webp",
      type: "image",
      mime: "image/webp",
      size: 60000,
      transfer: 60200,
      time: 110,
      responseHeaders: [...cdnHit, longLived],
    },
  ],
  [
    500,
    {
      url: `https://api.shop.example/v1/stock/42?token=${SECRET}`,
      type: "fetch",
      mime: "application/json",
      size: 300,
      transfer: 450,
      connection: "3",
      initiator: { type: "script", url: "https://www.shop.example/js/app.js" },
      responseHeaders: [header("cache-control", "no-store")],
    },
  ],
]);

const homeTrace = generateTrace({
  requests: 6,
  urls: home.log.entries.slice(1).map((e) => e.request.url),
  seed: 20260601,
});

const JOURNEY = [
  { name: "Home", har: home, trace: homeTrace },
  { name: "Product", har: product },
];

// ── Writing the fixtures ──────────────────────────────────────────────────────

// The core sources of a release, in a temporary folder, and its module.
async function loadCore(tag, dir) {
  const archive = execFileSync("git", ["archive", "--format=tar", tag, "packages/core/src"], {
    cwd: root,
    maxBuffer: 256 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  return import(pathToFileURL(join(dir, "packages", "core", "src", "index.ts")).href);
}

function writeFlow(core) {
  const pages = JOURNEY.map(({ name, har: raw, trace }) => ({
    name,
    har: core.parseHarJson(JSON.stringify(raw)),
    ...(trace ? { trace: core.parseTraceJson(JSON.stringify(trace)) } : {}),
  }));
  return core.generateFlow(pages);
}

const versions = process.argv.slice(2).map(Number);
for (const version of versions.length > 0 ? versions : Object.keys(WRITERS).map(Number)) {
  const tag = WRITERS[version];
  if (!tag) throw new Error(`No release writes flow version ${version}: add it to WRITERS`);
  const dir = mkdtempSync(join(tmpdir(), `htv-flow-v${version}-`));
  try {
    const flow = writeFlow(await loadCore(tag, dir));
    if (flow.version !== version) {
      throw new Error(`${tag} writes flow version ${flow.version}, not ${version}`);
    }
    const path = join(fixtures, `flow-v${version}.fixture.json`);
    writeFileSync(path, `${JSON.stringify(flow, null, 2)}\n`);
    console.log(`flow-v${version}.fixture.json: written by ${tag}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
