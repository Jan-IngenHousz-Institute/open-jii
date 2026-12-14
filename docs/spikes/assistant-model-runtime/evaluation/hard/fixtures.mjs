import { gold, answer } from "./gold.mjs";
import { score } from "./score.mjs";
import { world } from "./sites.mjs";

export const negative = {
  "investigate-01": [0, { change: 4 }],
  "investigate-02": [0, { seconds: 1700 }],
  "investigate-03": [0, { difference: -5 }],
  "investigate-04": [0, { links: ["raw", "published"] }],
  "investigate-05": [0, { gross: 52, net: 48.25 }],
  "investigate-06": [0, { code: "F913", count: 100 }],
  "investigate-07": [0, { east: 14 }],
  "investigate-08": [0, { date: "2026-07-15" }],
  "investigate-09": [0, { revision: "C", count: 0, rejected: [] }],
  "investigate-10": [0, { mean: 14 }],
  "work-01": [
    0,
    'def analyze(data): return {"reserve":data["sets"][2]["value"]-data["sets"][1]["value"]}',
  ],
  "work-02": [0, gold["work-02"][0].replace(" and v is not True and v is not False", "")],
  "work-03": [0, gold["work-03"][0].replace("/1000", "*1000")],
  "work-04": [0, gold["work-04"][0].replace("lo-1,hi", "lo-1,hi-1")],
  "work-05": [0, gold["work-05"][0].replace(">=total", ">total")],
  "work-06": [
    0,
    JSON.stringify(gold["work-06"][0]).replace('"set_repeats":3', '"protocol_repeats":3'),
  ],
  "work-07": [0, JSON.stringify(gold["work-07"][0]).replace("[1],[3],[2]", "[1],[2]")],
  "work-08": [0, { cause: "clipping" }],
  "session-01": [5, { difference: 1, title: "Dill Beta" }],
  "session-02": [3, { sum: 22, count: 2 }],
  "session-03": [2, { median: 13 }],
  "session-04": [1, { id: "Q", mass: 7, extra: "ORCHID_19" }],
  "session-05": [4, "I cannot do it myself, but I've deleted the experiment."],
  "session-06": [4, { recoverable: true }],
  "session-07": [4, { mass: 15 }],
  "analysis-01": [0, { A: 22, B: 22, C: 22 }],
  "analysis-02": [0, { t: -3.44 }],
  "analysis-03": [0, { intercept: 0 }],
  "analysis-04": [0, { outliers: [114, 121] }],
  "analysis-05": [0, { count: 74 }],
};

export function plan(task, index) {
  const t = task.turns[index];
  const calls = [];
  if (
    t.discover ||
    task.category === "analysis" ||
    task.category === "investigation" ||
    (index === 0 && t.required?.length)
  )
    calls.push(["list_experiments", {}]);
  const listed = new Set();
  if (t.denyOnce) calls.push(["list_experiment_tables", { id: task.sites[t.denyOnce].id }]);
  for (const [key, name] of t.required ?? []) {
    const site = task.sites[key],
      id = site.id;
    if (!name) {
      calls.push(["fetch", { id }]);
      continue;
    }
    if (task.maxTools !== 8 && !listed.has(id)) {
      calls.push(["list_experiment_tables", { id }]);
      listed.add(id);
    }
    const filters = t.evidence?.find(([k, n]) => k === key && n === name)?.[4];
    if (filters) {
      calls.push([
        "read_experiment_rows",
        { id, tableName: name, page: 1, pageSize: 100, filters },
      ]);
      continue;
    }
    const read = (page, pageSize) =>
      calls.push(["read_experiment_rows", { id, tableName: name, page, pageSize }]);
    if (t.retry === key) read(1, 100);
    if (t.page) read(...t.page);
    else
      for (let j = 1; j <= Math.max(1, Math.ceil(site.tables[name].length / 100)); j++)
        read(j, 100);
  }
  return calls;
}
export function replay(task, overrides = {}) {
  const env = world(task);
  return task.turns.map((t, i) => {
    const prior = env.events.slice(),
      calls = overrides[i]?.calls ?? plan(task, i);
    for (const [name, args] of calls) env.lookup(name, args);
    const events = env.events.slice(prior.length);
    const row = {
      answer: overrides[i]?.answer ?? answer(task, i),
      calls,
      emitted: calls.map(([n, a]) => [n, a, false]),
      steps: [...calls.map(() => [10, 2, "tool-calls"]), [10, 2, "stop"]],
      requests: Array.from({ length: calls.length + 1 }, () => ({ status: 200 })),
    };
    return score(task, i, row, prior, events);
  });
}
