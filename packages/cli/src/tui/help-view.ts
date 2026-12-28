import { RESOURCE_QUERY_HELP } from "@htv/core";
import { helpRows } from "./keys.js";
import { BLANK, panel, seg, table, wrap } from "./lines.js";
import type { Line } from "./lines.js";

/** The keys of the terminal report and the syntax of the request filter, one panel each. */
export function helpRegion(width: number): Line[] {
  const inner = width - 4;
  return [
    ...panel(
      "Keys",
      table(
        ["Key", "Action"],
        helpRows().map(([key, action]) => [seg(key, { bold: true }), action])
      ),
      width
    ),
    ...panel(
      "Filter syntax",
      [
        ...wrap(
          "Terms separated by spaces, all of which a request must match. A bare word matches the URL, field:value narrows by a field, a leading - keeps what does not match, and double quotes keep spaces in a value. An unknown field reads as URL text.",
          inner
        ),
        BLANK,
        ...table(
          ["Field", "Values", "Example"],
          RESOURCE_QUERY_HELP.map((h) => [seg(h.field, { bold: true }), h.values, h.example])
        ),
        BLANK,
        ...wrap("Example: domain:*.cdn.com type:js -is:cached larger-than:50k", inner),
      ],
      width
    ),
  ];
}
