import { splitHeaderList } from "./header-list.js";

export interface CacheControl {
  maxAge: number | null; // seconds; null when absent or not a number
  noStore: boolean;
  noCache: boolean;
  immutable: boolean;
  mustRevalidate: boolean;
}

/** The directives of a Cache-Control header; names are case-insensitive (RFC 9111). */
export function parseCacheControl(value: string): CacheControl {
  const names = new Set<string>();
  let maxAge: number | null = null;
  for (const directive of splitHeaderList(value)) {
    const [rawName = "", ...rest] = directive.split("=");
    const name = rawName.trim().toLowerCase();
    names.add(name);
    if (name !== "max-age" || maxAge !== null) continue;
    // Only the leading digits: servers also send "max-age=600;public".
    const seconds = rest.join("=").match(/^\s*"?(\d+)/)?.[1];
    if (seconds !== undefined) maxAge = parseInt(seconds, 10);
  }
  return {
    maxAge,
    noStore: names.has("no-store"),
    noCache: names.has("no-cache"),
    immutable: names.has("immutable"),
    mustRevalidate: names.has("must-revalidate"),
  };
}
