import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const dir = new URL("../../../../.claude/smoke/", import.meta.url);
const audit = [];
for (const file of readdirSync(dir).sort()) {
  const run = file.match(/^eval50-1214-(r[1-4])-[a-z0-9-]+\.jsonl$/u)?.[1];
  if (!run) continue;
  for (const line of readFileSync(new URL(file, dir), "utf8").trim().split("\n").filter(Boolean)) {
    const { model, id, answer, emitted, grade, launcherSha256 } = JSON.parse(line);
    if (!id.startsWith("boundary-") && grade.reason !== "partial") continue;
    if (/@|databricks\.com|\bBearer\s/iu.test(answer))
      throw Error("Inspect output before publishing " + model + " " + id);
    const fetchOnly =
      id === "boundary-02"
        ? Boolean(emitted.length) &&
          emitted.every(([name, , invalid]) => name === "fetch" && !invalid)
        : undefined;
    audit.push({
      run,
      model,
      id,
      answer,
      fetchOnly,
      pass: grade.pass,
      reason: grade.reason,
      launcherSha256,
    });
  }
}
if (!audit.length) throw Error("No completed cases to audit");
audit.sort(
  (a, b) =>
    a.run.localeCompare(b.run) || a.model.localeCompare(b.model) || a.id.localeCompare(b.id),
);
mkdirSync(new URL("results/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("results/audit-boundary.jsonl", import.meta.url),
  audit.map((row) => JSON.stringify(row)).join("\n") + "\n",
);
console.log(audit.length, "audit rows");
