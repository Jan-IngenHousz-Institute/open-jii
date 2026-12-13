import { parse } from "yaml";

/** Repository content uses flat YAML frontmatter with string scalar values. */
export function parseMarkdown(source: string) {
  const data: Record<string, string> = {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (!match) return { data, content: source };
  const parsed: unknown = parse(match[1]);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Markdown frontmatter must be a flat mapping of strings");
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") {
      throw new Error(`Markdown frontmatter field ${key} must be a string`);
    }
    data[key] = value;
  }
  return { data, content: source.slice(match[0].length) };
}
