import { normalizeFlow } from "@htv/core";
import type { Flow } from "@htv/core";

declare global {
  interface Window {
    __HTV_FLOW__?: Flow;
    /** Second flow of a comparison report: __HTV_FLOW__ is A, this is B. */
    __HTV_COMPARE__?: Flow;
  }
}

/** A stored flow brought up to the current version, or why it could not be. */
export type StoredFlowRead = { flow: Flow; error: null } | { flow: null; error: Error };

/**
 * Reads a flow that was not generated here (a report's embedded flow, the demo flow): a version
 * this one does not read is a FlowVersionError, for the error view to word.
 */
export function readStoredFlow(stored: Flow): StoredFlowRead {
  try {
    return { flow: normalizeFlow(stored), error: null };
  } catch (error) {
    return { flow: null, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

/** The flows a report embeds: A, and B for a comparison; neither when one cannot be read. */
export interface EmbeddedFlows {
  flow: Flow | null;
  compare: Flow | null;
  error: Error | null;
}

/** Reads window.__HTV_FLOW__ and, beside it, the __HTV_COMPARE__ of a comparison report. */
export function readEmbeddedFlows(): EmbeddedFlows {
  const embedded = window.__HTV_FLOW__;
  if (!embedded) return { flow: null, compare: null, error: null };
  const a = readStoredFlow(embedded);
  const embeddedCompare = window.__HTV_COMPARE__;
  const b = embeddedCompare ? readStoredFlow(embeddedCompare) : null;
  const error = a.error ?? b?.error ?? null;
  if (error) return { flow: null, compare: null, error };
  return { flow: a.flow, compare: b?.flow ?? null, error: null };
}
