import { describe, expect, it } from "vitest";
import { detectCdnCacheStatus, profileResourceCache } from "../src/inference/cache-analyzer.js";
import { linkPreloadedUrls } from "../src/analysis/render-timing.js";
import { makeEntry, makeHar } from "./helpers/synthetic-har.js";

function harWithLink(link: string) {
  const har = makeHar([makeEntry({ url: "https://example.com/a.js", resourceType: "script" })]);
  har.documentEntry.responseHeaders = { ...har.documentEntry.responseHeaders, link };
  return har;
}

describe("Link header, as the render report reads it", () => {
  it("keeps a comma and a link inside a quoted parameter out of the link list", () => {
    const har = harWithLink(
      '</a.js>; rel=prefetch; title="x, </fake.js>; rel=preload", </real.js>; rel=preload'
    );
    expect([...linkPreloadedUrls(har)]).toEqual(["https://example.com/real.js"]);
  });

  it("reads a rel given in single quotes or in capitals", () => {
    const har = harWithLink("</a.js>; rel='preload', </b.js>; REL=Preload");
    expect([...linkPreloadedUrls(har)].sort()).toEqual([
      "https://example.com/a.js",
      "https://example.com/b.js",
    ]);
  });
});

describe("Cache-Control, as the cache profile reads it", () => {
  it.each(["Max-Age=60", "MAX-AGE=60", "public, max-age=60"])("reads max-age from %s", (value) => {
    expect(profileResourceCache({ "cache-control": value }).maxAge).toBe(60);
  });

  it("reads the other directives whatever their case", () => {
    const profile = profileResourceCache({
      "cache-control": "No-Store, Immutable, Must-Revalidate",
    });
    expect(profile).toMatchObject({ noStore: true, immutable: true, mustRevalidate: true });
  });

  it("does not take s-maxage for max-age", () => {
    expect(profileResourceCache({ "cache-control": "s-maxage=60" }).maxAge).toBeNull();
  });
});

describe("Cache-Status, as the CDN status reads it", () => {
  it("keeps a quoted comma with an escaped quote inside one member", () => {
    const header = 'Edge; hit, Origin; fwd=miss; detail="a \\", b"; hit';
    expect(detectCdnCacheStatus({ "cache-status": header })).toBe("miss");
  });
});
