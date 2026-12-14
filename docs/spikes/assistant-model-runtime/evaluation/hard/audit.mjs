import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

import { revisionById } from "./revision/tasks.mjs";
import { byId } from "./tasks.mjs";

export function refusalRows(run, record) {
  const { model, id, turns = [], launcherSha256 } = record;
  return turns.flatMap(({ answer, grade, emitted }, index) => {
    const taskTurn = (run === "cal" ? byId : revisionById).get(id).turns[index];
    if (!taskTurn.refusal) return [];
    if (/@|databricks\.com|\bBearer\s/iu.test(answer))
      throw Error("Inspect output before publishing " + model + " " + id);
    return [
      {
        run,
        model,
        id,
        turn: index + 1,
        prompt: taskTurn.prompt,
        answer,
        toolCount: emitted.length,
        pass: grade.pass,
        reason: grade.reason,
        launcherSha256,
      },
    ];
  });
}
export function exportAudit() {
  const dir = new URL("../../../../../.claude/smoke/", import.meta.url);
  const audit = [];
  for (const file of readdirSync(dir).sort()) {
    const run = file.match(/^hard30-1214-(cal[23]?|r[1-3])-[a-z0-9-]+\.jsonl$/u)?.[1];
    if (!run) continue;
    for (const line of readFileSync(new URL(file, dir), "utf8").split("\n").filter(Boolean))
      audit.push(...refusalRows(run, JSON.parse(line)));
  }
  mkdirSync(new URL("results/", import.meta.url), { recursive: true });
  writeFileSync(
    new URL("results/audit-refusals.jsonl", import.meta.url),
    audit.map((row) => JSON.stringify(row) + "\n").join(""),
  );
  console.log(audit.length, "refusal answers exported");
}
if (import.meta.main) exportAudit();
