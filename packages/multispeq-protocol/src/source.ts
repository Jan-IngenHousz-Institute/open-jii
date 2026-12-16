import { pointer } from "./schedule.ts";

export interface Range {
  from: number;
  to: number;
}
export function indexSource(text: string) {
  const keys = new Map<string, Range>(),
    values = new Map<string, Range>(),
    duplicates: Range[] = [];
  const stack: { path: string; next: number | string; start: number }[] = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}[\]]|[^\s,:[\]{}"]+/g;
  for (const match of text.matchAll(tokens)) {
    const [token] = match,
      from = match.index,
      to = from + token.length;
    if (token === "]" || token === "}") {
      const entry = stack.pop();
      if (entry) values.set(entry.path, { from: entry.start, to });
      continue;
    }
    const parent = stack.length ? stack[stack.length - 1] : undefined;
    if (
      parent &&
      typeof parent.next === "string" &&
      token.startsWith('"') &&
      text[to + text.slice(to).search(/\S/)] === ":"
    ) {
      parent.next = JSON.parse(token) as string;
      const path = pointer(parent.path, parent.next);
      if (keys.has(path)) duplicates.push({ from, to });
      keys.set(path, { from, to });
      continue;
    }
    const path = parent ? pointer(parent.path, parent.next) : "";
    if (parent && typeof parent.next === "number") parent.next++;
    if (stack.length > 64) throw new RangeError();
    if (token === "[" || token === "{")
      stack.push({ path, next: token === "[" ? 0 : "", start: from });
    else values.set(path, { from, to });
  }
  function locate(path: string, key = false): Range {
    const exact = (key ? keys : values).get(path);
    if (exact) return exact;
    while (path && !values.has(path)) path = path.slice(0, path.lastIndexOf("/"));
    const from = values.get(path)?.from ?? 0;
    return { from, to: Math.min(text.length, from + 1) };
  }
  return { keys, values, duplicates, locate };
}
