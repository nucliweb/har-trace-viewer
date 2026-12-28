import { describe, expect, it } from "vitest";
import { parseCacheControl } from "../src/utils/cache-control.js";
import { splitHeaderList, splitUnquoted } from "../src/utils/header-list.js";
import { parseLinkHeader } from "../src/utils/link-header.js";

describe("splitUnquoted", () => {
  it("splits outside quotes only and keeps escaped quotes inside the string", () => {
    expect(splitUnquoted('a, "b, c", d\\e, "f \\", g"', ",")).toEqual([
      "a",
      ' "b, c"',
      " d\\e",
      ' "f \\", g"',
    ]);
  });

  it("keeps empty parts and a dangling backslash", () => {
    expect(splitUnquoted('a;;"b\\', ";")).toEqual(["a", "", '"b\\']);
  });
});

describe("splitHeaderList", () => {
  it("trims the members and drops the empty ones", () => {
    expect(splitHeaderList(' a ,, "b, c" ,')).toEqual(["a", '"b, c"']);
  });
});

describe("parseCacheControl", () => {
  it("reads directives whatever their case, and a quoted max-age", () => {
    expect(parseCacheControl('No-Cache, MAX-AGE="30", Immutable')).toEqual({
      maxAge: 30,
      noStore: false,
      noCache: true,
      immutable: true,
      mustRevalidate: false,
    });
  });

  it("takes the first max-age and ignores one that is not a number", () => {
    expect(parseCacheControl("max-age=5, max-age=9").maxAge).toBe(5);
    expect(parseCacheControl("max-age=soon").maxAge).toBeNull();
    expect(parseCacheControl("").maxAge).toBeNull();
  });

  it("reads the digits of a max-age with something else after them", () => {
    expect(parseCacheControl("max-age=31536000;public").maxAge).toBe(31536000);
    expect(parseCacheControl("max-age=60 public").maxAge).toBe(60);
  });
});

describe("parseLinkHeader", () => {
  it("reads targets and relations, with quotes, single quotes or none", () => {
    expect(
      parseLinkHeader(
        '<https://a.test/>; rel="dns-prefetch Preconnect"; title="x, y", </b.js>; rel=preload, <c>; REL=\'next\''
      )
    ).toEqual([
      { url: "https://a.test/", rels: ["dns-prefetch", "preconnect"] },
      { url: "/b.js", rels: ["preload"] },
      { url: "c", rels: ["next"] },
    ]);
  });

  it("keeps a link without rel and skips a fragment without a target", () => {
    expect(parseLinkHeader("</a>, nonsense")).toEqual([{ url: "/a", rels: [] }]);
  });
});
