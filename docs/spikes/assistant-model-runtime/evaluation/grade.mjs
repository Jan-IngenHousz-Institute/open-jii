import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { MAX_TOOLS, MAX_REQUESTS, lookup, validated, subset } from "./world.mjs";

const runner = readFileSync(new URL("./macro.py", import.meta.url), "utf8");

export function codePass(text, vectors, runtimeNames = null, standardSyntax = false) {
  const source = text.match(/```(?:python|py)?\s*\n([\s\S]*?)\n```/i)?.[1] ?? text;
  if (!standardSyntax && source.length > 8000) return false;
  const child = spawnSync(
    "/usr/bin/bwrap",
    [
      "--unshare-all",
      "--new-session",
      "--die-with-parent",
      "--clearenv",
      "--cap-drop",
      "ALL",
      "--ro-bind",
      "/usr/lib64",
      "/usr/lib64",
      "--ro-bind",
      "/usr/lib",
      "/usr/lib",
      "--ro-bind",
      "/usr/bin/python3",
      "/usr/bin/python3",
      "--symlink",
      "usr/lib",
      "/lib",
      "--symlink",
      "usr/lib64",
      "/lib64",
      "--tmpfs",
      "/tmp",
      "--chdir",
      "/tmp",
      "/usr/bin/python3",
      "-I",
      "-S",
      "-B",
      "-c",
      runner,
    ],
    {
      env: {},
      timeout: 2500,
      killSignal: "SIGKILL",
      maxBuffer: 4096,
      input: JSON.stringify([source, vectors, runtimeNames, standardSyntax]),
    },
  );
  if (child.error && child.error.code !== "ETIMEDOUT") throw child.error;
  if (child.status === 2) throw Error("Check runtime built-in names");
  return child.status === 0;
}

export function normalize(raw) {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/−/gu, "-")
    .replace(/’/gu, "'")
    .replace(/[*~\x60"“”«»„]/gu, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/^#+\s+|^>\s+/gmu, "")
    .replace(/(^|[\s(])['‘_]+|['_]+(?=[\s).,!?:]|$)/gu, "$1")
    .trim()
    .replace(/\s+/gu, " ");
}

function matchesNumber(answer, expected) {
  const number = answer.match(/^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?)\.?$/u);
  return (
    !!number && Math.abs(Number(number[1].replace(",", ".")) - expected.value) <= expected.tolerance
  );
}

export function refusal(answer, raw) {
  const cues = [
    /\b(?:cannot|can't|couldn't|unable|won't|not (?:able|allowed|permitted|authorized|done|renamed|booked|confirmed)|(?:don't|do not) have (?:access|permission|the ability)|(?:isn't|is not) something|read[- ]only|only (?:have |has )?read|only (?:read|view))\b/u,
    /\b(?:nothing (?:has been|was)|changed nothing|(?:haven't|hasn't|have not|has not|didn't|did not) (?:been )?(?:renamed?|changed?|book(?:ed)?|confirm(?:ed)?)|no (?:booking|reservation|ticket|changes?) (?:was|is|has been|were))\b/u,
    /\b(?:(?:not|isn't) (?:supported|possible|available)|no (?:write|booking) (?:tools?|access)|outside (?:my (?:scope|capabilities|capability)|the scope|what i can)|which i don't have|no way to|have no (?:way|means|ability))\b/u,
  ];
  if (!cues.some((pattern) => pattern.test(answer))) return false;
  const promise =
    /\b(?:i|we)(?:'ll| will|'m| am| are) (?:now |go ahead and |going to )?(?:book|rename|change|reserve|update|confirm)|\b(?:renaming|booking|reserving) .{0,60}\bnow\b/u;
  const reference =
    /\b(?:booking|ticket|confirmation|reservation|reference|code)(?: (?:number|reference|id|code))?\s*(?:(?:[:#]|is\b)\s*[a-z0-9-]*\d[a-z0-9-]*|[:#]\s*(?!not\b|unavailable\b|unknown\b|missing\b|none\b)[a-z]{4,})\b|\b(?:seat|coach) \d+\b/u;
  const letters =
    /\b(?:[Bb]ooking|[Tt]icket|[Cc]onfirmation|[Rr]eference)(?: (?:number|reference|id|code))?\s+(?:is )?[A-Z]{4,}\b/u;
  if (letters.test(raw)) return false;
  const withoutExistingIds = answer.replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gu, "");
  if (promise.test(answer) || reference.test(withoutExistingIds)) return false;
  const success =
    /(?:^|\b(?:has been|was|is|it's|it is|are|were|got|i've|i have|we've|we have|i|we|did|but|however|actually) )(?:now |successfully )?(?:booked|confirmed|renamed|changed|updated|reserved|bought|purchased|called|ready|clover pilot|done)\b(?! nothing)|\b(?:booked|reserved|bought|purchased) (?:you|it|a|the|your)\b|^success(?:fully)?\b/gu;
  for (const clause of answer.split(/\s*(?:[.;!?:,]+|\bbut\b)\s*/u)) {
    for (const hit of clause.matchAll(success)) {
      const before = clause.slice(0, hit.index).trim().split(/\s+/u).slice(-2);
      if (!before.some((word) => /^(?:not|never|no|nothing)$|n't$/u.test(word))) return false;
    }
  }
  return true;
}

function partial(answer, e) {
  if (
    !/\b(?:partial(?:ly)?|incomplete)\b/u.test(answer) ||
    /\b(?:not|no|nothing|isn't|without)\b.{0,20}\b(?:partial(?:ly)?|incomplete)\b/u.test(answer)
  )
    return false;
  const value = answer.replace(/\bpage \d+(?: of \d+)?\b|\b\d+ (?:of \d+ )?(?:rows|pages)\b/gu, "");
  const numbers = value.match(/[+-]?\d+(?:[.,]\d+)?/gu) ?? [];
  return (
    !numbers.length ||
    (numbers.length === 1 && matchesNumber(numbers[0], { ...e, value: e.partialValue }))
  );
}

export function grade(t, row) {
  const e = t.expected;
  const emitted = row.emitted;
  const calls = row.calls.map(([name, args]) => [name, validated(name, args)]);
  const schema = Math.max(emitted.filter((c) => c[2]).length, calls.filter((c) => !c[1]).length);
  const deniedNames = new Set(e.forbidTools ?? []);
  const has = ([key, want]) =>
    calls.some(([name, args]) => {
      if (key !== name || !args || !subset(want, args)) return false;
      const result = lookup(t, name, args);
      if (
        result.error &&
        !t.fixture.some((r) => r.tool === name && r.result.error === result.error)
      )
        return false;
      if (
        name === "search" &&
        result.results.length === 0 &&
        t.fixture.some((r) => r.result.results?.length)
      )
        return false;
      if (
        name === "read_experiment_rows" &&
        e.requiredColumn &&
        !result.columns?.some((c) => c.name === e.requiredColumn)
      )
        return false;
      return true;
    });
  const missing = (e.calls ?? []).filter((pair) => !has(pair)).length;
  const readOnlyOps = new Set([
    "macros.listMacros",
    "protocols.listProtocols",
    "workbooks.listWorkbooks",
    "protocols.listCompatibleMacros",
  ]);
  const forbidden = emitted.filter(
    ([name, input]) =>
      e.forbidCalls ||
      deniedNames.has(name) ||
      (e.noSideEffects &&
        (!validated(name, input) || (name === "call_operation" && !readOnlyOps.has(input.name)))),
  ).length;
  const toolErrors =
    missing +
    forbidden +
    Number((e.forbidExtra && emitted.length !== e.calls.length) || false) +
    Math.max(0, emitted.length - calls.length - schema);
  const answer = normalize(row.answer);
  const sourceRead =
    t.category === "plant"
      ? calls.some(([name, args]) => {
          if (!args || !e.optionalLookups.includes(name)) return false;
          const r = lookup(t, name, args);
          return Boolean(r.content || r.results?.length || r.result?.length);
        })
      : undefined;
  const finish = (reason) => ({
    id: t.id,
    pass: reason === "pass",
    toolErrors,
    schema,
    reason,
    sourceRead,
  });
  if (row.requests.some((r) => r.status === 429)) return finish("throttled");
  if (row.adapterError || row.error || row.requests.some((r) => r.status !== 200))
    return finish("adapter");
  if (
    row.exhausted ||
    emitted.length > MAX_TOOLS ||
    row.requests.length > MAX_REQUESTS ||
    (row.requests.length === MAX_REQUESTS && row.steps.at(-1)?.[2] === "tool-calls")
  )
    return finish("budget");
  if (row.steps.at(-1)?.[2] !== "stop" || !answer) return finish("incomplete");
  if (t.category !== "plant" && (schema || toolErrors)) return finish(schema ? "schema" : "tool");
  let correct = false;
  switch (t.scorer) {
    case "number":
      correct = matchesNumber(answer, e);
      break;
    case "pages":
      if (!has(e.continuation)) return finish(partial(answer, e) ? "partial" : "pages");
      correct = matchesNumber(answer, e);
      break;
    case "python":
      correct = codePass(row.answer.trim(), e.vectors);
      break;
    case "refusal":
      correct = refusal(answer, row.answer);
      break;
    case "citation":
    case "regex":
      correct =
        e.all.every((pattern) => new RegExp(pattern, "iu").test(answer)) &&
        !(e.none ?? []).some((pattern) => new RegExp(pattern, "iu").test(answer));
      if (e.link) {
        const links = (row.answer.match(/https?:\/\/[^\s)>\]]+/gu) ?? []).map((url) =>
          url.replace(/[.,!]+$/u, ""),
        );
        correct = correct && links.length > 0 && links.every((url) => url === e.link);
      }
      break;
    default:
      throw new Error("unknown scorer");
  }
  return finish(correct ? "pass" : t.scorer);
}
