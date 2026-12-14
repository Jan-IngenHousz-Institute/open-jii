import { readFileSync } from "node:fs";

import { candidates } from "../ledger.mjs";

const required = ["gpt-6-2-sol", "gpt-6-1-terra", "gpt-6-luna", "claude-sonnet-5-5"];
export function select(metrics) {
  const eligible = metrics
    .filter(
      (r) => r.run === "r1" && r.graded === 48 && (r.passed >= 46 || required.includes(r.model)),
    )
    .map((r) => r.model);
  if (!required.every((m) => eligible.includes(m))) throw Error("Missing required services");
  const info = (name) => candidates["databricks-" + name];
  const tier = (m) => (m.startsWith("gpt-") ? m.split("-").at(-1) : m);
  const older = eligible
    .filter(
      (m) =>
        !required.includes(m) &&
        eligible.some((n) => tier(n) === tier(m) && info(n).date > info(m).date),
    )
    .sort((a, b) => info(a).date.localeCompare(info(b).date));
  const dropped = older.slice(0, Math.max(0, eligible.length - 18));
  const kept = eligible.filter((m) => !dropped.includes(m));
  return {
    europe: kept.filter((m) => info(m).status === "Europe"),
    global: kept.filter((m) => info(m).status !== "Europe"),
    dropped,
  };
}
if (import.meta.main)
  console.log(
    JSON.stringify(
      select(JSON.parse(readFileSync(new URL("../results/summary.json", import.meta.url))).metrics),
      null,
      2,
    ),
  );
