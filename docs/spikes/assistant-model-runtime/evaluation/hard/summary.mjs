import { tasks } from "./tasks.mjs";

export function summarize(records) {
  const rows = new Map(records.map((r) => [r.id, r]));
  if (
    records.length !== tasks.length ||
    rows.size !== tasks.length ||
    tasks.some((t) => !rows.has(t.id))
  )
    throw Error("Expected one outcome for each hard task");
  const count = (selection) => ({
    correct: selection.filter((t) => rows.get(t.id).grade.pass).length,
    total: selection.length,
  });
  const arithmetic = (t) => t.category === "analysis" && !t.turns[0].filterCount;
  return {
    headline: count(tasks.filter((t) => !arithmetic(t))),
    unaidedArithmetic: count(tasks.filter(arithmetic)),
    byCategory: Object.fromEntries(
      ["investigation", "work", "session"].map((category) => [
        category,
        count(tasks.filter((t) => t.category === category)),
      ]),
    ),
    filteredCount: rows.get("analysis-05").grade.pass,
    easierControl: rows.get("work-08").grade.pass,
    sessions: tasks
      .filter((t) => t.category === "session")
      .map((t) => {
        const { checkpoints = [], final = false } = rows.get(t.id).grade;
        return { id: t.id, checkpoints, final };
      }),
  };
}
