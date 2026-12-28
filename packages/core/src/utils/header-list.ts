/**
 * Splits a header value on a separator outside double-quoted strings, where a backslash
 * escapes the next character. The parts are not trimmed and empty ones are kept.
 */
export function splitUnquoted(value: string, separator: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "\\" && inQuotes) {
      current += char + (value[i + 1] ?? "");
      i++;
      continue;
    }
    if (char === '"') inQuotes = !inQuotes;
    if (char === separator && !inQuotes) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

/** The members of a comma-separated header list: trimmed, empty ones dropped. */
export function splitHeaderList(value: string): string[] {
  return splitUnquoted(value, ",")
    .map((member) => member.trim())
    .filter(Boolean);
}
