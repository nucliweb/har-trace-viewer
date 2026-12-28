export interface HeaderLink {
  url: string; // the <target>, as written
  rels: string[]; // the relation types, lowercased: rel="dns-prefetch preconnect" gives two
}

// Splits a Link header into its links: on the commas outside the <URL> and outside
// quoted parameter values.
function splitLinks(linkHeader: string): string[] {
  const links: string[] = [];
  let current = "";
  let inUrl = false;
  let inQuotes = false;
  for (const char of linkHeader) {
    if (char === "<" && !inQuotes) inUrl = true;
    else if (char === ">" && !inQuotes) inUrl = false;
    else if (char === '"' && !inUrl) inQuotes = !inQuotes;
    else if (char === "," && !inUrl && !inQuotes) {
      links.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  links.push(current);
  return links;
}

/** The links of a Link header (RFC 8288) that have a target. Parameter names are case-insensitive. */
export function parseLinkHeader(linkHeader: string): HeaderLink[] {
  const links: HeaderLink[] = [];
  for (const part of splitLinks(linkHeader)) {
    const url = part.match(/<([^>]+)>/)?.[1];
    if (!url) continue;
    const relMatch = part.match(/;\s*rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]+))/i);
    const rel = relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "";
    links.push({ url, rels: rel.toLowerCase().split(/\s+/).filter(Boolean) });
  }
  return links;
}
