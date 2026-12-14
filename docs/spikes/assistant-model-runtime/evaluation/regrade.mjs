import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

import { codePass } from "./grade.mjs";
import { tasks } from "./world.mjs";

const dir = new URL("../../../../.claude/smoke/", import.meta.url);
const wrapper = readFileSync(
  new URL("../../../../apps/macro-sandbox/lib/wrappers/wrapper.py", import.meta.url),
  "utf8",
);
const literal = wrapper.match(/"__builtins__":\s*\{([^}]+)\}/u)[1];
const names = [...literal.matchAll(/"(\w+)":\s*\1\b/gu)].map((match) => match[1]);
assert.ok(names.includes("isinstance") && !names.includes("type"));
assert.ok(codePass("def analyze(x): return int(isinstance(x, list))", [[[], 1]], names));
assert.ok(!codePass("def analyze(x): return int(type(x) is list)", [[[], 1]], names));
assert.ok(!codePass("def analyze(x): return x.get('mass')", [[{ mass: 1 }, 1]], names));
const rows = [];
for (const file of readdirSync(dir).sort()) {
  const run = file.match(/^eval50-1214-(r[1-4])-[a-z0-9-]+\.jsonl$/u)?.[1];
  if (!run) continue;
  for (const line of readFileSync(new URL(file, dir), "utf8").trim().split("\n").filter(Boolean)) {
    const { model, id, answer, grade } = JSON.parse(line);
    const t = tasks.find((t) => t.id === id);
    if (t.scorer !== "python") continue;
    const vectors = t.expected.vectors;
    const runtimePass = codePass(answer.trim(), vectors, names);
    const passed = runtimePass && ["pass", "python"].includes(grade.reason);
    const empty = !answer.trim();
    const missingMass =
      passed && id === "number-07"
        ? codePass(answer.trim(), [[{}, { total: 0 }]], names)
        : undefined;
    const constraint = empty
      ? "empty"
      : /\bdata\.get\(/u.test(answer)
        ? "attribute"
        : /\btype\(/u.test(answer)
          ? "type"
          : undefined;
    rows.push({
      run,
      model,
      id,
      raw: grade.pass,
      passed,
      missingMass,
      constraint,
      sha256: createHash("sha256").update(answer).digest("hex"),
    });
  }
}
rows.sort(
  (a, b) =>
    a.run.localeCompare(b.run) || a.model.localeCompare(b.model) || a.id.localeCompare(b.id),
);
if (!rows.length) throw Error("Missing private answers");
writeFileSync(
  new URL("./results/macro-verdicts.jsonl", import.meta.url),
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
);
console.log(
  rows.length,
  "replayed",
  rows.filter((r) => r.passed !== r.raw).map((r) => [r.model, r.id, r.passed]),
  "Missing key fails for",
  rows.filter((r) => r.missingMass === false).map((r) => r.model),
);
