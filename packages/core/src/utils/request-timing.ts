import type { HarEntry } from "../types.js";

/**
 * When a request left the browser and when its first response byte arrived, on the HAR
 * clock (ms from the page origin). HAR counts TLS inside connect, so the request leaves
 * once blocked, dns and connect are over. The wait is read from the timing, the one place
 * the parser takes `ttfb` from as well.
 */
export function requestTiming(entry: Pick<HarEntry, "startTime" | "timing">): {
  requestedAtMs: number;
  firstByteAtMs: number;
} {
  const { blocked, dns, connect, send, wait } = entry.timing;
  const requestedAtMs = entry.startTime + blocked + dns + connect;
  return { requestedAtMs, firstByteAtMs: requestedAtMs + send + wait };
}
