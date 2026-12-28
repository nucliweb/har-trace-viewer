import type { Key } from "ink";

/**
 * The keys of the terminal report, in one table. The handler looks a pressed key up in it, the
 * status bar shows the hints of the bindings that are live, and the help lists their labels: a
 * key that is added or changed here is added or changed in the three.
 */

export const TABS = [
  "Findings",
  "Waterfall",
  "Resources",
  "Overview",
  "Steps",
  "Hosts",
  "Cache & network",
] as const;
export type TabName = (typeof TABS)[number];

// The tabs that show one side of a comparison at a time, picked with a/b.
export const SIDED_TABS: readonly TabName[] = [
  "Findings",
  "Waterfall",
  "Resources",
  "Cache & network",
];

// What the keys do depends on what is on screen: the tabs, the details of a request, the help,
// or the filter being typed. "all" bindings work in every one.
type Mode = "main" | "detail" | "help" | "filter" | "all";

/** What the app shows, which decides what a key does and which hints the status bar gives. */
export interface KeyContext {
  mode: Exclude<Mode, "all">;
  current: TabName;
  /** The tab lists the page's requests: the waterfall or the resources. */
  listing: boolean;
  compare: boolean;
  /** A flow of several pages, which p/P and the arrows walk. */
  multiPage: boolean;
  /** A request is under the cursor. */
  hasRow: boolean;
  /** A filter is kept. */
  filtered: boolean;
  hasMouse: boolean;
  narrow: boolean;
  /** The view is taller than the terminal. */
  scrollable: boolean;
  /** The findings have evidence the folded view leaves out. */
  moreEvidence: boolean;
  expanded: boolean;
  /** The table of the hosts is wider than the terminal. */
  wideTable: boolean;
}

/** A hint of the status bar: `at` orders it among the others of the same mode. */
interface Hint {
  at: number;
  text: string;
}

export interface Binding {
  id: string;
  mode: Mode;
  /** The keys that trigger it, by the names `keyName` gives; "text" is any printable input. */
  keys: readonly string[];
  /** The condition on what is shown for the binding to be live; always, when missing. */
  when?: (c: KeyContext) => boolean;
  /**
   * The row of the help that lists the keys. Bindings that share the label share the row, and
   * the description is the one of the binding that has it.
   */
  help?: { keys: string; text?: string };
  /** The hint in the status bar while the binding is live; none when it returns null. */
  hint?: (c: KeyContext) => Hint | null;
}

const DIGITS = TABS.map((_, i) => String(i + 1));
const SCROLL_KEYS = ["up", "down", "pageUp", "pageDown", "home", "end", "space"] as const;
const SCROLL_HELP = "↑/↓, PgUp/PgDn, Home/End, Space";
const scrollLabel = (narrow: boolean) => (narrow ? "↑/↓ scroll" : "↑/↓ PgUp/PgDn Home/End scroll");
const hint = (at: number, text: string): Hint => ({ at, text });

const defineBindings = <const T extends readonly Binding[]>(bindings: T) => bindings;

// The order of the table is the order of the help; the status bar orders its hints by `at`.
const TABLE = defineBindings([
  {
    id: "tabs",
    mode: "main",
    keys: [...DIGITS, "tab", "shift+tab"],
    help: { keys: `1-${TABS.length}, Tab, Shift+Tab`, text: "switch tabs" },
    hint: () => hint(10, `1-${TABS.length}/Tab tabs`),
  },
  {
    id: "step-walk",
    mode: "main",
    keys: ["left", "right"],
    when: (c) => c.current === "Steps",
    help: {
      keys: "←/→",
      text: "walk the steps (Steps tab) or the pages of a multi-page flow",
    },
    hint: () => hint(20, "←/→ step"),
  },
  {
    id: "page-walk",
    mode: "main",
    keys: ["left", "right"],
    when: (c) => c.current !== "Steps" && c.multiPage,
    help: { keys: "←/→" },
    hint: () => hint(20, "←/→ page"),
  },
  {
    id: "pages",
    mode: "main",
    keys: ["p", "P"],
    when: (c) => c.multiPage,
    help: { keys: "p/P", text: "next and previous page" },
  },
  {
    id: "scroll",
    mode: "main",
    keys: SCROLL_KEYS,
    when: (c) => !c.listing,
    help: {
      keys: SCROLL_HELP,
      text: "scroll, or move the cursor over the waterfall and the resources",
    },
    hint: (c) => (c.scrollable ? hint(30, scrollLabel(c.narrow)) : null),
  },
  {
    id: "cursor",
    mode: "main",
    keys: SCROLL_KEYS,
    when: (c) => c.listing,
    help: { keys: SCROLL_HELP },
    hint: (c) => (c.hasRow ? hint(50, "↑/↓ move") : null),
  },
  {
    id: "detail-open",
    mode: "main",
    keys: ["enter"],
    when: (c) => c.listing && c.hasRow,
    help: {
      keys: "Enter",
      text: "the details of the request under the cursor (Enter, Esc or q goes back)",
    },
    hint: (c) => hint(60, c.narrow ? "Enter open" : "Enter details"),
  },
  {
    id: "request-step",
    mode: "detail",
    keys: ["n", "N"],
    help: { keys: "n/N", text: "the next and previous request, in the details" },
    hint: (c) => hint(20, c.narrow ? "n/N request" : "n/N next/previous request"),
  },
  {
    id: "side",
    mode: "main",
    keys: ["a", "b"],
    when: (c) => c.compare,
    help: { keys: "a/b", text: "the side of a comparison shown" },
    hint: (c) => (SIDED_TABS.includes(c.current) ? hint(40, "a/b side") : null),
  },
  {
    id: "filter-open",
    mode: "main",
    keys: ["/"],
    when: (c) => c.listing,
    help: {
      keys: "/",
      text: "filter the waterfall and the resources (Enter keeps it, Esc clears it)",
    },
    // On a narrow terminal a kept filter names the key that clears it instead.
    hint: (c) => (c.narrow && c.filtered ? null : hint(70, "/ filter")),
  },
  {
    id: "party",
    mode: "main",
    keys: ["f"],
    when: (c) => c.listing,
    help: { keys: "f", text: "cycle the party: first, third, all" },
    hint: (c) => (c.narrow ? null : hint(80, "f party")),
  },
  {
    id: "axis",
    mode: "main",
    keys: ["z"],
    when: (c) => c.current === "Waterfall",
    help: { keys: "z", text: "zoom the waterfall's axis on the page load and back" },
    hint: (c) => (c.narrow ? null : hint(90, "z axis")),
  },
  {
    id: "sort",
    mode: "main",
    keys: ["s"],
    when: (c) => c.current === "Resources",
    help: { keys: "s/S", text: "the column the resources sort by, and its direction" },
    hint: (c) => (c.narrow ? null : hint(90, "s sort")),
  },
  {
    id: "sort-reverse",
    mode: "main",
    keys: ["S"],
    when: (c) => c.current === "Resources",
    help: { keys: "s/S" },
    hint: (c) => (c.narrow ? null : hint(91, "S reverse")),
  },
  {
    id: "evidence",
    mode: "main",
    keys: ["e"],
    when: (c) => c.current === "Findings",
    help: { keys: "e", text: "all the evidence of the findings, or the first three rows of each" },
    hint: (c) =>
      c.moreEvidence
        ? hint(110, c.narrow ? "e evidence" : `e ${c.expanded ? "less" : "all"} evidence`)
        : null,
  },
  {
    id: "columns",
    mode: "main",
    keys: ["<", ">"],
    when: (c) => c.current === "Hosts",
    help: {
      keys: "< >",
      text: "scroll the columns of a table wider than the terminal (Hosts tab)",
    },
    hint: (c) => (c.wideTable ? hint(120, "< > columns") : null),
  },
  {
    id: "mouse",
    mode: "main",
    keys: ["m"],
    when: (c) => c.hasMouse,
    help: {
      keys: "m",
      text: "the mouse on or off: the wheel scrolls, a click picks a tab or a request; off frees the terminal's text selection (Shift, or Option in iTerm2, + drag selects while it is on)",
    },
  },
  {
    id: "help-open",
    mode: "main",
    keys: ["?"],
    help: { keys: "?", text: "this help (scrolls like a list; ?, q or Esc closes it)" },
    hint: () => hint(130, "? help"),
  },
  {
    id: "quit",
    mode: "main",
    keys: ["q"],
    help: { keys: "q, Ctrl+C", text: "quit; q closes the help and the details first" },
    hint: () => hint(140, "q quit"),
  },
  { id: "quit-ctrl-c", mode: "all", keys: ["ctrl+c"], help: { keys: "q, Ctrl+C" } },
  {
    // Esc is not a quit key: an escape sequence split across reads arrives as a bare Esc.
    id: "filter-clear-kept",
    mode: "main",
    keys: ["esc"],
    when: (c) => c.listing && c.filtered,
    hint: (c) => hint(c.narrow ? 70 : 100, "Esc clear filter"),
  },
  {
    id: "detail-close",
    mode: "detail",
    keys: ["esc", "enter", "q"],
    hint: (c) => hint(30, c.narrow ? "Esc back" : "Esc/Enter/q back"),
  },
  {
    id: "detail-help",
    mode: "detail",
    keys: ["?"],
    hint: () => hint(40, "? help"),
  },
  {
    id: "detail-scroll",
    mode: "detail",
    keys: SCROLL_KEYS,
    hint: (c) => (c.scrollable ? hint(10, scrollLabel(c.narrow)) : null),
  },
  {
    id: "help-close",
    mode: "help",
    keys: ["?", "q", "esc"],
    hint: () => hint(20, "? q Esc close help"),
  },
  {
    id: "help-scroll",
    mode: "help",
    keys: SCROLL_KEYS,
    hint: (c) => hint(10, scrollLabel(c.narrow)),
  },
  {
    id: "filter-clear",
    mode: "filter",
    keys: ["esc"],
    hint: () => hint(30, "Esc clear"),
  },
  {
    id: "filter-keep",
    mode: "filter",
    keys: ["enter"],
    hint: () => hint(20, "Enter keep"),
  },
  { id: "filter-erase", mode: "filter", keys: ["backspace", "delete"] },
  {
    id: "filter-type",
    mode: "filter",
    keys: ["text"],
    hint: () => hint(10, "type to filter"),
  },
]);

export const BINDINGS: readonly Binding[] = TABLE;
export type BindingId = (typeof TABLE)[number]["id"];

/**
 * The name of a key as the table spells it; a printable key is its own character. Pasted text
 * arrives as one input and names no key: "delete" is a word to filter by, not the Delete key.
 */
export function keyName(input: string, key: Key): string {
  if (key.ctrl && input === "c") return "ctrl+c";
  if (key.escape) return "esc";
  if (key.return) return "enter";
  if (key.tab) return key.shift ? "shift+tab" : "tab";
  if (key.upArrow) return "up";
  if (key.downArrow) return "down";
  if (key.leftArrow) return "left";
  if (key.rightArrow) return "right";
  if (key.pageUp) return "pageUp";
  if (key.pageDown) return "pageDown";
  if (key.home) return "home";
  if (key.end) return "end";
  if (key.backspace) return "backspace";
  if (key.delete) return "delete";
  if (input.length > 1) return "";
  return input === " " ? "space" : input;
}

/** Whether the key is printable input, which the filter takes as text. */
export const isText = (input: string, key: Key) => input !== "" && !key.ctrl && !key.meta;

/** The first live binding of the context that the named key triggers, if any. */
export function findBinding(c: KeyContext, name: string, text: boolean): Binding | undefined {
  return BINDINGS.find(
    (b) =>
      (b.mode === "all" || b.mode === c.mode) &&
      (b.keys.includes(name) || (text && b.keys.includes("text"))) &&
      (b.when?.(c) ?? true)
  );
}

/** The hints of the live bindings of the context, in the order of the status bar. */
export function hintsOf(c: KeyContext): string[] {
  return BINDINGS.filter((b) => (b.mode === "all" || b.mode === c.mode) && (b.when?.(c) ?? true))
    .flatMap((b) => b.hint?.(c) ?? [])
    .sort((a, b) => a.at - b.at)
    .map((h) => h.text);
}

/** The rows of the help: the keys and what they do, in the order of the table. */
export function helpRows(): [string, string][] {
  const rows = new Map<string, string>();
  for (const b of BINDINGS) {
    if (!b.help) continue;
    rows.set(b.help.keys, b.help.text ?? rows.get(b.help.keys) ?? "");
  }
  return [...rows];
}
