import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FLOW_VERSION, FlowVersionError, MIN_FLOW_VERSION } from "@htv/core";
import type { Flow } from "@htv/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.js";
import { ViewErrorBoundary } from "../src/components/ViewErrorBoundary.js";
import { MessagesContext } from "../src/i18n/context.js";
import { ca } from "../src/i18n/ca.js";
import { en } from "../src/i18n/en.js";
import { es } from "../src/i18n/es.js";
import { readEmbeddedFlows, readStoredFlow } from "../src/lib/stored-flow.js";
import { makeFlow } from "./fixtures.js";
import { loadOnDemandModules } from "./lazy.js";

// A report's embedded flow, as the browser reads it from the page: through JSON.
const stored = (version: number): Flow => ({
  ...(JSON.parse(JSON.stringify(makeFlow())) as Flow),
  version,
});

const versions = (found: number) => ({
  found,
  minimum: MIN_FLOW_VERSION,
  supported: FLOW_VERSION,
});

const NEWER = FLOW_VERSION + 1;
const OLDER = MIN_FLOW_VERSION - 1;

beforeAll(loadOnDemandModules);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  delete window.__HTV_FLOW__;
  delete window.__HTV_COMPARE__;
  vi.restoreAllMocks();
});

describe("a report whose flow this version cannot read", () => {
  it("says a newer htv wrote it, instead of drawing it", () => {
    window.__HTV_FLOW__ = stored(NEWER);
    render(<App />);

    expect(screen.getByRole("heading", { name: en.errors.flowTitle })).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      en.errors.flowVersion["flow-too-new"](versions(NEWER))
    );
    expect(screen.queryByRole("region", { name: /diagram|flow/i })).not.toBeInTheDocument();
  });

  it("says to regenerate a flow older than the oldest version it reads", () => {
    window.__HTV_FLOW__ = stored(OLDER);
    render(<App />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      en.errors.flowVersion["flow-too-old"](versions(OLDER))
    );
  });

  it("rejects a comparison whose second flow it cannot read", () => {
    window.__HTV_FLOW__ = stored(FLOW_VERSION);
    window.__HTV_COMPARE__ = stored(NEWER);
    render(<App />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      en.errors.flowVersion["flow-too-new"](versions(NEWER))
    );
    expect(screen.queryByRole("region", { name: /^A · / })).not.toBeInTheDocument();
  });

  it("goes back to the start screen", async () => {
    const user = userEvent.setup();
    window.__HTV_FLOW__ = stored(NEWER);
    render(<App />);

    await user.click(screen.getByRole("button", { name: en.errors.startOver }));

    expect(screen.getByText("Build your flow")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("draws an older flow it can read, upgraded", async () => {
    window.__HTV_FLOW__ = stored(MIN_FLOW_VERSION);
    render(<App />);

    expect(await screen.findByRole("region", { name: /diagram|flow/i })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ViewErrorBoundary — a flow it was handed", () => {
  it.each([
    ["English", en],
    ["Spanish", es],
    ["Catalan", ca],
  ])("words a version error in %s", (_name, messages) => {
    render(
      <MessagesContext.Provider value={messages}>
        <ViewErrorBoundary error={new FlowVersionError(OLDER)} onReset={() => undefined}>
          <p>diagram</p>
        </ViewErrorBoundary>
      </MessagesContext.Provider>
    );

    expect(screen.getByRole("heading", { name: messages.errors.flowTitle })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      messages.errors.flowVersion["flow-too-old"](versions(OLDER))
    );
    expect(screen.queryByText("diagram")).not.toBeInTheDocument();
  });

  it("words any other error as a view that could not be drawn", () => {
    render(
      <ViewErrorBoundary error={new Error("unreadable")} onReset={() => undefined}>
        <p>diagram</p>
      </ViewErrorBoundary>
    );

    expect(screen.getByRole("heading", { name: en.errors.viewTitle })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(en.errors.viewMessage);
  });
});

describe("reading a stored flow", () => {
  it("upgrades a flow it reads", () => {
    const read = readStoredFlow(stored(MIN_FLOW_VERSION));

    expect(read.error).toBeNull();
    expect(read.flow?.version).toBe(FLOW_VERSION);
  });

  it("returns why it cannot read a flow", () => {
    const read = readStoredFlow(stored(NEWER));

    expect(read.flow).toBeNull();
    expect(read.error).toBeInstanceOf(FlowVersionError);
  });

  it("turns anything else thrown into an error", () => {
    const read = readStoredFlow(null as unknown as Flow);

    expect(read.flow).toBeNull();
    expect(read.error).toBeInstanceOf(Error);
  });

  it("reads no flow from a page that embeds none", () => {
    expect(readEmbeddedFlows()).toEqual({ flow: null, compare: null, error: null });
  });

  it("drops the comparison's B when its A embeds no flow", () => {
    window.__HTV_COMPARE__ = stored(FLOW_VERSION);

    expect(readEmbeddedFlows()).toEqual({ flow: null, compare: null, error: null });
  });

  it("reads both flows of a comparison", () => {
    window.__HTV_FLOW__ = stored(FLOW_VERSION);
    window.__HTV_COMPARE__ = stored(MIN_FLOW_VERSION);

    const read = readEmbeddedFlows();

    expect(read.error).toBeNull();
    expect(read.flow?.version).toBe(FLOW_VERSION);
    expect(read.compare?.version).toBe(FLOW_VERSION);
  });

  it("reads neither flow when A cannot be read", () => {
    window.__HTV_FLOW__ = stored(OLDER);
    window.__HTV_COMPARE__ = stored(FLOW_VERSION);

    const read = readEmbeddedFlows();

    expect(read).toMatchObject({ flow: null, compare: null });
    expect(read.error).toBeInstanceOf(FlowVersionError);
  });
});
