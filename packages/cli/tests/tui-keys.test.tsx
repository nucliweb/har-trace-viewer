import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { generateFlow } from "@htv/core";
import type { Flow } from "@htv/core";
import { TuiApp } from "../src/tui/App";
import { helpRegion } from "../src/tui/help-view";
import { BINDINGS, TABS, findBinding, helpRows, hintsOf } from "../src/tui/keys";
import type { Binding, BindingId, KeyContext } from "../src/tui/keys";
import { lineText } from "../src/tui/lines";
import {
  criticalCss,
  makeEntry,
  makeHar,
  makeTrace,
  secondaryImage,
  thirdPartyScript,
} from "../../core/tests/helpers/synthetic-har";
import { renderTui } from "./tui-probe";

const ESC = "\u001B";
const RIGHT = `${ESC}[C`;
const DOWN = `${ESC}[B`;

function firstView(): Flow {
  const har = makeHar(
    [
      criticalCss(100),
      secondaryImage(200),
      thirdPartyScript(300),
      makeEntry({
        url: "https://example.com/app/chunk-47TTPNLV.js",
        startTime: 150,
        transferSize: 20_000,
        responseHeaders: { "cache-control": "no-cache, no-store" },
      }),
    ],
    { onContentLoad: 300, onLoad: 500 }
  );
  return generateFlow([{ name: "First view", har, trace: makeTrace(150, 400) }]);
}

function repeatView(): Flow {
  const har = makeHar(
    [
      { ...criticalCss(100), fromCache: "disk" as const },
      { ...secondaryImage(200), fromCache: "memory" as const },
    ],
    { onContentLoad: 150, onLoad: 200 }
  );
  return generateFlow([{ name: "Repeat view", har, trace: makeTrace(110, 250) }]);
}

function twoPages(): Flow {
  const second = makeHar([makeEntry({ url: "https://shop.example.com/cart.css" })]);
  second.documentEntry.url = "https://shop.example.com/cart";
  return generateFlow([
    { name: "Home", har: makeHar([criticalCss(100), secondaryImage(200)]) },
    { name: "Cart", har: second },
  ]);
}

// Five 404s: a finding with more evidence than the three rows it shows folded.
function brokenPage(): Flow {
  const missing = [1, 2, 3, 4, 5].map((n) =>
    makeEntry({ url: `https://example.com/missing-${n}.js`, status: 404, transferSize: 100 * n })
  );
  return generateFlow([{ name: "Broken", har: makeHar(missing) }]);
}

interface Size {
  rows?: number;
  columns?: number;
}
const app = (flow: Flow, size: Size = {}, compare?: Flow) => (
  <TuiApp
    flow={flow}
    compare={compare}
    version="1.0.0"
    rows={size.rows ?? 40}
    columns={size.columns}
  />
);

// A view of the app: what is rendered and the keys that bring it up.
interface View {
  name: string;
  element: ReactElement;
  setup: string[];
}

const views: View[] = [];
const add = (name: string, element: ReactElement, ...setup: string[]) =>
  views.push({ name, element, setup });

for (const columns of [80, 100]) {
  const at = `at ${columns} columns`;
  const size = { columns };
  for (const tab of ["1", "2", "3", "4", "5", "6", "7"]) {
    add(`tab ${tab} ${at}`, app(firstView(), size), tab);
  }
  add(`a filter kept on the waterfall ${at}`, app(firstView(), size), "2", "/", "js", "\r");
  add(
    `a filter with no match on the waterfall ${at}`,
    app(firstView(), size),
    "2",
    "/",
    "zzz",
    "\r"
  );
  add(
    `a filter with no match on the resources ${at}`,
    app(firstView(), size),
    "3",
    "/",
    "zzz",
    "\r"
  );
  add(`the filter being typed ${at}`, app(firstView(), size), "2", "/");
  add(`the details of a request ${at}`, app(firstView(), size), "2", "\r");
  add(`the details, short terminal ${at}`, app(firstView(), { columns, rows: 12 }), "2", "\r");
  add(`the help ${at}`, app(firstView(), { columns, rows: 12 }), "?");
  add(`pages ${at}`, app(twoPages(), size), "2");
  add(`steps of several pages ${at}`, app(twoPages(), size), "5");
  add(`evidence ${at}`, app(brokenPage(), { columns, rows: 60 }));
  add(`comparison, overview ${at}`, app(firstView(), size, repeatView()), "4");
  add(`comparison, findings ${at}`, app(firstView(), size, repeatView()));
  add(`comparison, waterfall ${at}`, app(firstView(), size, repeatView()), "2");
  add(`comparison, steps ${at}`, app(firstView(), size, repeatView()), "5");
  add(`comparison, hosts ${at}`, app(firstView(), size, repeatView()), "6");
}

// The key that each hint of the status bar promises, written here by hand as an independent
// oracle: the status bar and the handler are checked against it, not against each other.
const HINT_KEYS: [RegExp, string][] = [
  [/^1-7\/Tab tabs$/, "\t"],
  [/^←\/→ (step|page)$/, RIGHT],
  [/^↑\/↓( PgUp\/PgDn Home\/End)? scroll$/, DOWN],
  [/^a\/b side$/, "b"],
  [/^↑\/↓ move$/, DOWN],
  [/^Enter (details|open)$/, "\r"],
  [/^\/ filter$/, "/"],
  [/^f party$/, "f"],
  [/^z axis$/, "z"],
  [/^s sort$/, "s"],
  [/^S reverse$/, "S"],
  [/^Esc clear filter$/, ESC],
  [/^e (all|less) evidence$|^e evidence$/, "e"],
  [/^< > columns$/, ">"],
  [/^\? help$/, "?"],
  [/^q quit$/, "q"],
  [/^\? q Esc close help$/, "?"],
  [/^n\/N (next\/previous )?request$/, "n"],
  [/^Esc(\/Enter\/q)? back$/, ESC],
  [/^type to filter$/, "x"],
  [/^Enter keep$/, "\r"],
  [/^Esc clear$/, ESC],
];

const statusOf = (frame: string) => frame.split("\n").at(-1) ?? "";
const statusHints = (frame: string) =>
  statusOf(frame)
    .trim()
    .replace(/\s+\d+(-\d+)?\/\d+$/, "")
    .split(/\s+·\s+/)
    // The test renderer is 100 columns wide: a hint cut by it is not a hint to judge.
    .filter((hint) => !hint.endsWith("…"));

describe("the status bar hints", () => {
  it.each(views.map((v) => [v.name, v] as const))(
    "promise only keys that do something: %s",
    async (_name, view) => {
      const probe = renderTui(view.element);
      await probe.press(...view.setup);
      const hints = statusHints(probe.lastFrame()!);
      probe.unmount();

      const lies: string[] = [];
      for (const hint of hints) {
        const entry = HINT_KEYS.find(([pattern]) => pattern.test(hint));
        if (!entry) {
          lies.push(`"${hint}" is not a hint this test knows`);
          continue;
        }
        const fresh = renderTui(view.element);
        await fresh.press(...view.setup);
        const before = fresh.lastFrame();
        await fresh.press(entry[1]);
        if (fresh.lastFrame() === before) lies.push(`"${hint}" does nothing`);
        fresh.unmount();
      }
      expect(lies).toEqual([]);
    }
  );
});

// ---- The table: every binding does what it says, and the help and the status bar follow it.

const SEQUENCES: Record<string, string> = {
  up: `${ESC}[A`,
  down: DOWN,
  right: RIGHT,
  left: `${ESC}[D`,
  pageUp: `${ESC}[5~`,
  pageDown: `${ESC}[6~`,
  home: `${ESC}[H`,
  end: `${ESC}[F`,
  tab: "\t",
  "shift+tab": `${ESC}[Z`,
  enter: "\r",
  esc: ESC,
  backspace: "\u007F",
  delete: `${ESC}[3~`,
  space: " ",
  "ctrl+c": "\u0003",
  text: "x",
};
const sequence = (name: string) => SEQUENCES[name] ?? name;
// The keys that move back have something to move back over only after a trip to the end.
const BACKWARD = new Set(["up", "pageUp", "home"]);

interface Scenario {
  element: ReactElement;
  /** The keys that set the scene for pressing the named key, so that the key has an effect. */
  setup: (name: string) => string[];
}
const scene = (element: ReactElement, ...keys: string[]): Scenario => ({
  element,
  setup: () => keys,
});
const withEnd = (name: string, keys: string[]) =>
  BACKWARD.has(name) ? [...keys, sequence("end")] : keys;

const small = { rows: 12 };

// One scenario per binding: a binding without one fails the typecheck and the test below.
const SCENARIOS: Record<BindingId, Scenario> = {
  tabs: {
    element: app(firstView()),
    setup: (name) => (/^\d$/.test(name) ? [name === "2" ? "1" : "2"] : []),
  },
  "step-walk": {
    element: app(firstView()),
    setup: (name) => ["5", ...(name === "left" ? [RIGHT] : [])],
  },
  "page-walk": scene(app(twoPages()), "6"),
  pages: scene(app(twoPages()), "6"),
  scroll: {
    element: app(firstView(), { rows: 10 }),
    setup: (name) => withEnd(name, ["7"]),
  },
  cursor: { element: app(firstView()), setup: (name) => withEnd(name, ["2"]) },
  "detail-open": scene(app(firstView()), "2"),
  "request-step": {
    element: app(firstView()),
    setup: (name) => ["2", ...(name === "N" ? [DOWN] : []), "\r"],
  },
  side: {
    element: app(firstView(), {}, repeatView()),
    setup: (name) => ["2", ...(name === "a" ? ["b"] : [])],
  },
  "filter-open": scene(app(firstView()), "2"),
  party: scene(app(firstView()), "2"),
  axis: scene(app(firstView()), "2"),
  sort: scene(app(firstView()), "3"),
  "sort-reverse": scene(app(firstView()), "3"),
  evidence: scene(app(brokenPage(), { rows: 60 })),
  columns: {
    element: app(firstView(), { columns: 80 }),
    setup: (name) => ["6", ...(name === "<" ? [">"] : [])],
  },
  // The mouse is switched, not drawn: its test is apart.
  mouse: scene(app(firstView())),
  "help-open": scene(app(firstView())),
  quit: scene(app(firstView())),
  "quit-ctrl-c": scene(app(firstView())),
  "filter-clear-kept": scene(app(firstView()), "2", "/", "js", "\r"),
  "detail-close": scene(app(firstView()), "2", "\r"),
  "detail-help": scene(app(firstView()), "2", "\r"),
  "detail-scroll": {
    element: app(firstView(), small),
    setup: (name) => withEnd(name, ["2", "\r"]),
  },
  "help-close": scene(app(firstView()), "?"),
  "help-scroll": {
    element: app(firstView(), small),
    setup: (name) => withEnd(name, ["?"]),
  },
  "filter-clear": scene(app(firstView()), "2", "/"),
  "filter-keep": scene(app(firstView()), "2", "/"),
  "filter-erase": scene(app(firstView()), "2", "/", "ab"),
  "filter-type": scene(app(firstView()), "2", "/"),
};

const pairs = BINDINGS.filter((b) => b.id !== "mouse").flatMap((b) =>
  b.keys.map((name) => [`${b.id}: ${name}`, b.id, name] as const)
);

describe("the key table", () => {
  it("names each binding once, and has a scenario for each", () => {
    const ids = BINDINGS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(Object.keys(SCENARIOS).sort());
  });

  it.each(pairs)("has its effect when pressed in its context: %s", async (_label, id, name) => {
    const scenario = SCENARIOS[id as BindingId];
    const probe = renderTui(scenario.element);
    await probe.press(...scenario.setup(name));
    const before = probe.lastFrame();
    await probe.press(sequence(name));
    expect(probe.lastFrame()).not.toBe(before);
    probe.unmount();
  });

  it("switches the mouse with m", async () => {
    const switched: boolean[] = [];
    const mouse = {
      enabled: true,
      subscribe: () => () => undefined,
      setEnabled: (on: boolean) => switched.push(on),
    };
    const probe = renderTui(<TuiApp flow={firstView()} version="1.0.0" rows={40} mouse={mouse} />);
    await probe.press("m", "m");
    expect(switched).toEqual([false, true]);
    probe.unmount();
  });

  it("ignores m without a mouse to switch", async () => {
    const probe = renderTui(app(firstView()));
    const before = probe.lastFrame();
    await probe.press("m");
    expect(probe.lastFrame()).toBe(before);
    probe.unmount();
  });
});

// The keys that a label of the help names, as the table spells them.
const LABEL_NAMES: Record<string, string[]> = {
  "↑": ["up"],
  "↓": ["down"],
  "←": ["left"],
  "→": ["right"],
  PgUp: ["pageUp"],
  PgDn: ["pageDown"],
  Home: ["home"],
  End: ["end"],
  Space: ["space"],
  Enter: ["enter"],
  Tab: ["tab"],
  "Shift+Tab": ["shift+tab"],
  "Ctrl+C": ["ctrl+c"],
};
// A lone slash is the key itself, not a separator.
const namesOfLabel = (label: string) =>
  label === "/"
    ? ["/"]
    : label
        .split(/,\s*|\/|\s+/)
        .flatMap((token) =>
          /^1-\d$/.test(token)
            ? Array.from({ length: Number(token.slice(2)) }, (_, i) => String(i + 1))
            : (LABEL_NAMES[token] ?? [token])
        );

describe("text pasted into the app", () => {
  // A paste arrives as one input: the words that name a key are text like any other.
  it.each(["delete", "esc", "enter", "tab", "end"])("filters by the word %s", async (word) => {
    const probe = renderTui(app(firstView()));
    await probe.press("2", "/", "x", word);
    expect(probe.lastFrame()).toContain(`x${word}`);
    expect(statusOf(probe.lastFrame()!)).toContain("type to filter");
    probe.unmount();
  });

  it("does not take a word for the key it names", async () => {
    const probe = renderTui(app(firstView()));
    await probe.press("2");
    const before = probe.lastFrame();
    await probe.press("tab");
    expect(probe.lastFrame()).toBe(before);
    probe.unmount();
  });
});

describe("the help screen", () => {
  const labelled = BINDINGS.filter((b) => b.help);
  const labels = [...new Set(labelled.map((b) => b.help?.keys ?? ""))];

  it("lists, in each row, exactly the keys of the bindings that share its label", () => {
    for (const label of labels) {
      const keys = labelled.filter((b) => b.help?.keys === label).flatMap((b) => b.keys);
      expect([...namesOfLabel(label)].sort(), label).toEqual([...new Set(keys)].sort());
    }
  });

  it("describes each row once", () => {
    for (const label of labels) {
      const texts = labelled.filter((b) => b.help?.keys === label && b.help.text);
      expect(texts, label).toHaveLength(1);
    }
  });

  it("lists every key that the handler accepts, in a row of its own or in the text of one", () => {
    const listed = new Set(labels.flatMap(namesOfLabel));
    // Esc, Backspace and the typed text have no row of their own: the rows that open the filter
    // and the details say how they end and what they take.
    const unlisted = new Set(["esc", "backspace", "delete", "text"]);
    for (const b of BINDINGS) {
      for (const name of b.keys) {
        expect(listed.has(name) || unlisted.has(name), `${b.id}: ${name}`).toBe(true);
      }
    }
  });

  it("counts the tabs the app has", () => {
    const probe = renderTui(app(firstView()));
    expect(probe.lastFrame()).toContain(`${TABS.length} Cache`);
    expect(labels).toContain(`1-${TABS.length}, Tab, Shift+Tab`);
    probe.unmount();
  });

  it("shows every row of the table", () => {
    const shown = helpRegion(200).map(lineText).join("\n");
    for (const [keys, text] of helpRows()) {
      expect(shown).toContain(keys);
      expect(shown).toContain(text.slice(0, 30));
    }
  });
});

describe("the status bar and the table", () => {
  const bools = [false, true];
  const contexts: KeyContext[] = [];
  for (const mode of ["main", "detail", "help", "filter"] as const)
    for (const current of TABS)
      for (const compare of bools)
        for (const multiPage of bools)
          for (const hasRow of bools)
            for (const filtered of bools)
              for (const narrow of bools)
                for (const scrollable of bools)
                  for (const extra of bools)
                    contexts.push({
                      mode,
                      current,
                      listing: current === "Waterfall" || current === "Resources",
                      compare,
                      multiPage: multiPage && !compare,
                      hasRow,
                      filtered,
                      hasMouse: true,
                      narrow,
                      scrollable,
                      moreEvidence: extra && current === "Findings",
                      expanded: false,
                      wideTable: extra && current === "Hosts",
                    });
  const live = (b: Binding, c: KeyContext) =>
    (b.mode === "all" || b.mode === c.mode) && (b.when?.(c) ?? true);

  it("hints a binding only when its first key reaches it", () => {
    const shadowed = new Set<string>();
    for (const c of contexts) {
      for (const b of BINDINGS) {
        if (!live(b, c) || !b.hint?.(c)) continue;
        if (findBinding(c, b.keys[0] ?? "", false)?.id !== b.id)
          shadowed.add(`${b.id} in ${c.mode}`);
      }
    }
    expect([...shadowed]).toEqual([]);
  });

  it("gives one hint for each live binding that has one, and none for the others", () => {
    for (const c of contexts) {
      const expected = BINDINGS.filter((b) => live(b, c)).flatMap((b) => b.hint?.(c)?.text ?? []);
      expect([...hintsOf(c)].sort()).toEqual([...expected].sort());
    }
  });
});
