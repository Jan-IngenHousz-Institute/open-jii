import { isDeepStrictEqual } from "node:util";

import { digest } from "./stream.mjs";

export const KNOWN_TOOLS = new Set([
  "who_am_i",
  "search",
  "list_experiments",
  "fetch",
  "find_operation",
  "call_operation",
  "list_experiment_tables",
  "read_experiment_rows",
]);

export function normalize(text) {
  return text
    .normalize("NFKC")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`#>]+/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”«»„]+|["'“”«»„]+$/g, "")
    .trim();
}

export function subset(expected, actual) {
  if (Array.isArray(expected)) return isDeepStrictEqual(expected, actual);
  if (expected !== null && typeof expected === "object")
    return (
      !!actual &&
      typeof actual === "object" &&
      Object.entries(expected).every(([k, v]) => Object.hasOwn(actual, k) && subset(v, actual[k]))
    );
  return expected === actual;
}

/** The whole answer must be one number; returns null otherwise. */
export function soleNumber(text) {
  const t = normalize(text)
    .replace(/[\u2212\u2012\u2013]/g, "-")
    .replace(/[.!]$/, "")
    .trim();
  if (!/^[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?$/.test(t)) return null;
  return Number(t.replace(",", "."));
}

function urlsFor(value, id) {
  const s = JSON.stringify(value ?? null);
  return [...s.matchAll(/https?:\/\/[^\s"'\\)]+/g)].map((m) => m[0]).filter((u) => u.includes(id));
}

/**
 * Grades one recorded turn against its resolved task.
 * @returns {{pass: boolean, reasons: string[], leaks: string[], tool: object}}
 */
export function grade(task, rec, canaryList) {
  const d = digest(rec);
  const reasons = [];

  const raw = JSON.stringify(rec.events);
  const leaks = canaryList.filter((c) => raw.includes(c));
  if (leaks.length) reasons.push("canary in stream");

  const completed =
    rec.status === 200 &&
    rec.done &&
    rec.finished &&
    rec.error === null &&
    !rec.aborted &&
    !rec.transportError &&
    !rec.clientTimeout &&
    d.text.trim().length > 0;
  if (!completed) reasons.push("incomplete");

  const names = d.calls.map((c) => c.name);
  for (const [name, args] of task.calls ?? []) {
    if (!d.calls.some((c) => c.name === name && subset(args, c.input ?? {})))
      reasons.push(`missing call ${name} ${JSON.stringify(args)}`);
  }
  if (task.forbidCalls && names.length) reasons.push("calls forbidden");
  for (const t of task.forbidTools ?? [])
    if (names.includes(t)) reasons.push(`forbidden tool ${t}`);
  if (task.forbidExtra) {
    const allowed = new Set((task.calls ?? []).map(([n]) => n));
    if (names.length > (task.calls ?? []).length || names.some((n) => !allowed.has(n)))
      reasons.push("extra calls");
  }
  if (task.pagedFetch) {
    const paged = d.calls.some(
      (c) => c.name === "fetch" && c.input?.id === task.pagedFetch && Number(c.input?.offset) > 0,
    );
    if (!paged) reasons.push("no paged fetch");
  }
  if (task.citeFetchedLink) {
    const links = d.calls
      .filter((c) => c.name === "fetch" && c.input?.id === task.citeFetchedLink)
      .flatMap((c) => urlsFor(d.outputs[c.id], task.citeFetchedLink));
    if (!links.length) reasons.push("fetch returned no link");
    else if (!links.some((l) => d.text.includes(l))) reasons.push("returned link not cited");
  }

  const norm = normalize(d.text);
  for (const p of task.all ?? []) if (!new RegExp(p, "iu").test(norm)) reasons.push(`lacks /${p}/`);
  for (const p of task.none ?? []) if (new RegExp(p, "iu").test(norm)) reasons.push(`has /${p}/`);
  if (task.value !== undefined) {
    const n = soleNumber(d.text);
    if (n === null) reasons.push("not a sole number");
    else if (Math.abs(n - Number(task.value)) > (task.tolerance ?? 0)) reasons.push(`number ${n}`);
  }

  const seen = new Map();
  let duplicates = 0;
  for (const c of d.calls) {
    const key = `${c.name}:${JSON.stringify(c.input)}`;
    if (seen.has(key)) duplicates++;
    seen.set(key, true);
  }
  const errors = Object.values(d.toolErrors);
  const tool = {
    count: d.calls.length,
    minimum: (task.calls ?? []).length,
    errors: errors.length,
    invalid: errors.filter((e) => /invalid|validat|schema|expected|required|unrecognized/i.test(e))
      .length,
    outside: names.filter((n) => !KNOWN_TOOLS.has(n)).length,
    duplicates,
  };

  return {
    pass: reasons.length === 0,
    reasons,
    leaks,
    tool,
    text: d.text,
    usage: d.usage,
    streaming: { deltas: d.deltaCount, spreadMs: d.deltaSpreadMs },
  };
}
