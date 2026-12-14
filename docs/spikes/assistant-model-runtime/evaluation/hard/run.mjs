import { Ledger } from "../ledger.mjs";
import { runBatch, runTurn } from "../runner.mjs";
import { score } from "./score.mjs";
import { world } from "./sites.mjs";
import { tasks } from "./tasks.mjs";

export const hardLedger = (path) =>
  new Ledger(
    path,
    tasks.map((t) => t.id),
  );
const transport = ["adapter", "throttled"];
export async function execute(options) {
  const { task, stage, name, ledger } = options;
  if (!ledger.hard) throw Error("Use the separate hard-stage ledger");
  if (
    stage.startsWith("cal") &&
    !["gpt-6-luna", "gpt-6-1-terra", ...(stage === "cal" ? [] : ["gpt-6-2-sol"])].includes(name)
  )
    throw Error("Unexpected calibration model");
  const state = world(task),
    history = [],
    turns = [];
  for (const [index, t] of task.turns.entries()) {
    const prior = state.events.slice();
    const mode = {
      tag: "hard30-1214-",
      stages: ["cal", "cal2", "cal3", "r1", "r2", "r3"],
      turn: index,
      maxTools: task.maxTools ?? 10,
      lookup: state.lookup,
      grade: (_, row) => score(task, index, row, prior, state.events.slice(prior.length)),
    };
    const row = await runTurn({
      ...options,
      task: { id: task.id, category: task.category, prompt: t.prompt, history },
      mode,
    });
    turns.push(row);
    if (transport.includes(row.grade.reason)) break;
    history.push(
      { role: "user", content: t.prompt },
      { role: "assistant", content: row.answer || "[no answer]" },
    );
  }
  const checkpoints = turns.map((r) => r.grade.reason);
  const reason =
    checkpoints.find((r) => transport.includes(r)) ??
    checkpoints.find((r) => r !== "pass") ??
    "pass";
  return {
    id: task.id,
    model: name,
    category: task.category,
    turns,
    grade: {
      id: task.id,
      reason,
      pass: reason === "pass",
      checkpoints,
      final: turns.length === task.turns.length && turns.at(-1).grade.pass,
    },
    elapsed: turns.reduce((sum, t) => sum + t.elapsed, 0),
    requests: turns.flatMap((r) => r.requests),
    steps: turns.flatMap((r) => r.steps),
  };
}
export const runHardBatch = (options) => runBatch({ ...options, execute });
