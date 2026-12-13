// Literal personal aliases only; structural values remain intact.
export function replaceText(
  value: string,
  aliases: string[],
  tombstone: string,
  preserveStructuralValues = true,
) {
  let result = value;
  // Longest first prevents a short alias from exposing the rest of a longer one.
  for (const alias of [...new Set(aliases)].filter(Boolean).sort((a, b) => b.length - a.length)) {
    // UUIDs and timestamps are structural history, unless the whole value
    // is the account/provider identity being removed.
    if (
      preserveStructuralValues &&
      (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value) || /^\d{4}-\d\d-\d\dT/.test(value))
    ) {
      if (value === alias) return tombstone;
      continue;
    }
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(
      new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu"),
      tombstone,
    );
  }
  return result;
}
