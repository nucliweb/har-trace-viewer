import { FLOW_VERSION } from "./flow.js";
import { maskSecrets } from "../analysis/secret-rules.js";
import type { Flow } from "../types.js";

// Readers of a stored flow (a report's embedded flow, the JSON `--format json` writes) bring it
// up to the current shape here, one version at a time. See FLOW_VERSION for the history.

/**
 * The oldest flow version this version reads. Version 7 is the first whose flows all carry every
 * per-page report and the request details they rest on (method, protocol, initiator,
 * Server-Timing, raw metric values); version 6 flows were written in three shapes under one
 * number, and versions 0 to 5 never shipped in a release. An older flow is rejected: regenerating
 * it from its HAR is the only way to a correct current flow.
 */
export const MIN_FLOW_VERSION = 7;

/** One step of the chain: it reads a flow of version `from` and returns it as version from + 1. */
interface FlowMigration {
  from: number;
  migrate: (flow: Flow) => Flow;
}

/**
 * The chain, in order: one step per version from MIN_FLOW_VERSION to FLOW_VERSION − 1. Bumping
 * FLOW_VERSION adds the step from the previous version here, and its stored flow to the tests
 * (scripts/gen-flow-fixtures.mjs).
 */
export const FLOW_MIGRATIONS: readonly FlowMigration[] = [
  {
    // 7 → 8: entries gained every header (HarEntry.headers) and the compressed body size
    // (HarEntry.encodedBodySize). A version-7 flow never kept them and its HAR is not at hand, so
    // they stay absent; readers treat both as optional.
    from: 7,
    migrate: (flow) => flow,
  },
  {
    // 8 → 9: the secrets of everything kept from the HAR and the trace (URLs, titles, initiators,
    // Server-Timing descriptions, trace node names) are masked as a recording is read. A
    // version-8 flow kept them as recorded: a copy is masked by the same rules.
    from: 8,
    migrate: (flow) => maskSecrets(structuredClone(flow)),
  },
];

/** Why a stored flow cannot be read: "flow-too-old" or "flow-too-new". */
export type FlowVersionErrorCode = "flow-too-old" | "flow-too-new";

/**
 * A stored flow of a version this version does not read: older than MIN_FLOW_VERSION, or newer
 * than FLOW_VERSION (written by a later htv). The English `message` is for the command line;
 * `code` with the versions (`found`, and `minimum` to `supported` read) let the web app word it
 * in its own language.
 */
export class FlowVersionError extends Error {
  readonly code: FlowVersionErrorCode;
  readonly minimum = MIN_FLOW_VERSION;
  readonly supported = FLOW_VERSION;

  constructor(readonly found: number) {
    const newer = found > FLOW_VERSION;
    super(
      `Flow version ${found} comes from ${newer ? "a newer" : "an older"} htv; this one reads versions ${MIN_FLOW_VERSION} to ${FLOW_VERSION}. ${newer ? "Open it with a newer htv, or regenerate" : "Regenerate"} the report from the HAR.`
    );
    this.name = "FlowVersionError";
    this.code = newer ? "flow-too-new" : "flow-too-old";
  }
}

// The version a stored flow declares; one without a version predates versioning (version 0).
const storedVersion = (flow: Flow): number => (Number.isInteger(flow.version) ? flow.version : 0);

/**
 * Brings a stored flow up to the current version, applying each step of the chain from its own
 * version. Throws a FlowVersionError for a flow older than MIN_FLOW_VERSION or newer than
 * FLOW_VERSION. Never mutates the stored flow; a current one is returned as it is.
 */
export function normalizeFlow(stored: Flow): Flow {
  const version = storedVersion(stored);
  if (version < MIN_FLOW_VERSION || version > FLOW_VERSION) throw new FlowVersionError(version);
  if (version === FLOW_VERSION) return stored;
  const upgraded = FLOW_MIGRATIONS.filter((step) => step.from >= version).reduce(
    (flow, step) => step.migrate(flow),
    stored
  );
  return { ...upgraded, version: FLOW_VERSION };
}
