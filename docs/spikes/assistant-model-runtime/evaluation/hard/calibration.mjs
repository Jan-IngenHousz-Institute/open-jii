import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { format as markdown } from "prettier";

import { price } from "../ledger.mjs";
import { answer } from "./gold.mjs";
import { score } from "./score.mjs";
import { world } from "./sites.mjs";
import { summarize } from "./summary.mjs";
import { tasks } from "./tasks.mjs";

const results = new URL("results/", import.meta.url);
const file = new URL("calibration.jsonl", results);
const names = ["gpt-6-luna", "gpt-6-1-terra"];
const read = (path) =>
  readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
if (process.argv.includes("--extract")) {
  const dir = new URL("../../../../../.claude/smoke/", import.meta.url);
  const rows = names.flatMap((model) => {
    const raw = read(new URL("hard30-1214-cal-" + model + ".jsonl", dir));
    summarize(raw);
    return tasks.map((task) => {
      const r = raw.find((x) => x.id === task.id);
      assert.equal(r.model, model);
      assert.equal(r.steps.length, r.requests.length);
      const env = world(task);
      const checkpoints = r.turns.map((turn, index) => {
        const prior = env.events.slice();
        for (const [name, args] of turn.calls) env.lookup(name, args);
        const replay = score(task, index, turn, prior, env.events.slice(prior.length));
        if (task.id !== "investigate-10") assert.deepEqual(replay, turn.grade);
        else assert.ok(replay.pass && turn.grade.reason === "facts");
        return replay.reason;
      });
      const reason = checkpoints.find((v) => v !== "pass") ?? "pass";
      const grade = {
        id: r.id,
        pass: reason === "pass",
        reason,
        checkpoints,
        final: checkpoints.at(-1) === "pass",
      };
      const usage = r.requests.map(({ wire, input, output, status, microUSD }, i) => {
        assert.equal(status, 200);
        assert.equal(wire.effort, "medium");
        assert.equal(wire.maxOutputTokens, task.category === "analysis" ? 8192 : 1500);
        const [a, b] = r.steps[i];
        assert.equal(price(model, a, b, input, output), microUSD);
        return [a, b, input, output];
      });
      const clover = task.id === "investigate-10" ? JSON.parse(r.turns[0].answer) : undefined;
      if (clover) {
        const expected = JSON.parse(answer(task, 0));
        assert.deepEqual(
          { ...clover, links: clover.links.toSorted() },
          { ...expected, links: expected.links.toSorted(), discarded: "clover plain" },
        );
      }
      const countPages =
        task.id === "analysis-05"
          ? r.turns[0].calls
              .filter(([name]) => name === "read_experiment_rows")
              .map(([, args]) => [args.page, args.pageSize, args.filters?.length ?? 0])
          : undefined;
      if (countPages)
        assert.deepEqual(
          countPages,
          Array.from({ length: 6 }, (_, i) => [i + 1, 100, 0]),
        );
      const missedRead =
        task.id === "session-07" && !grade.pass
          ? r.turns[5].calls
              .filter(([name]) => name === "read_experiment_rows")
              .map(([, a]) => [a.page, a.pageSize])
          : undefined;
      const protocol =
        task.id === "work-06" && !grade.pass ? JSON.parse(r.turns[0].answer) : undefined;
      const analysisAnswer = task.category === "analysis" ? r.turns[0].answer.trim() : undefined;
      if (analysisAnswer && !/^[\s{}:a-zA-Z0-9.,_+\[\]"\-]+$/u.test(analysisAnswer))
        throw Error("Inspect " + r.id);
      return {
        countPages,
        missedRead,
        protocol,
        analysisAnswer,
        model,
        clover,
        id: r.id,
        grade,
        rawGrade: r.grade,
        elapsedMs: r.elapsed,
        usage,
        launcherSha256: r.launcherSha256,
      };
    });
  });
  mkdirSync(results, { recursive: true });
  writeFileSync(file, rows.map((r) => JSON.stringify(r) + "\n").join(""));
}

const records = read(file);
const sum = (items, f) => items.reduce((a, x) => a + f(x), 0);
const format = ({ correct, total }) => correct + "/" + total;
const cells = [];
const detail = [];
let total = 0;
for (const name of names) {
  const rows = records.filter((r) => r.model === name);
  const { headline, unaidedArithmetic, byCategory, filteredCount } = summarize(rows);
  assert.equal(
    rows.reduce((n, r) => n + r.grade.checkpoints.length, 0),
    65,
  );
  const raw = summarize(rows.map((r) => ({ ...r, grade: r.rawGrade }))).headline;
  const steps = rows.flatMap((r) => r.usage);
  const microUSD = sum(steps, (s) => price(name, ...s));
  total += microUSD;
  const input = sum(steps, (s) => s[0]);
  const output = sum(steps, (s) => s[1]);
  console.log(name, {
    headline,
    unaidedArithmetic,
    byCategory,
    filteredCount,
    input,
    output,
    requests: steps.length,
    microUSD,
  });
  const elapsed = rows.map((r) => r.elapsedMs).sort((a, b) => a - b);
  const p50 = (elapsed[14] + elapsed[15]) / 2000;
  const p95 = elapsed[Math.ceil(elapsed.length * 0.95) - 1] / 1000;
  cells.push([
    name,
    format(headline),
    format(raw),
    format(unaidedArithmetic),
    p50.toFixed(1),
    p95.toFixed(1),
    steps.length,
    (input / rows.length).toFixed(1),
    (output / rows.length).toFixed(1),
    (microUSD / rows.length / 1e6).toFixed(6),
    (microUSD / 1e6).toFixed(6),
  ]);
  for (const row of rows) {
    const { grade, usage } = row;
    const failures = grade.checkpoints.flatMap((v, i) =>
      v === "pass" ? [] : [(grade.checkpoints.length > 1 ? "turn " + (i + 1) + " " : "") + v],
    );
    if (!grade.pass) console.log(row.id, failures.join(", "));
    detail.push([
      name,
      row.id,
      failures.join(", ") || "pass",
      (row.elapsedMs / 1000).toFixed(1),
      usage.length,
      sum(usage, (s) => s[0]),
      sum(usage, (s) => s[1]),
      (sum(usage, (s) => price(name, ...s)) / 1e6).toFixed(6),
    ]);
  }
}
const pairs = tasks.map(({ id }) => [
  id,
  ...names.map((name) => records.find((r) => r.model === name && r.id === id).grade.pass),
]);
const paired = [
  [true, true, "Both passed"],
  [false, true, "Terra only"],
  [true, false, "Luna only"],
  [false, false, "Neither passed"],
].map(([luna, terra, description]) => {
  const ids = pairs.filter(([, a, b]) => a === luna && b === terra).map(([id]) => id);
  return [description, ids.length, ids.join(", ") || "None"];
});
console.log(paired);
const table = (header, rows) =>
  [header, header.map(() => "---"), ...rows].map((row) => "| " + row.join(" | ") + " |").join("\n");
console.log("Estimated total USD", total / 1e6);
writeFileSync(
  new URL("calibration.md", results),
  await markdown(
    [
      "# Hard-set calibration",
      "On 14 December 2026 the Europe sandbox ran each task once at medium effort. The headline includes the filtered count. The other four analyses measure unaided arithmetic. A session passes only if all six turns pass. These two calibration runs stay separate from the model comparison.",
      table(
        [
          "Model",
          "Corrected headline",
          "Raw headline",
          "Arithmetic",
          "p50 s",
          "p95 s",
          "Requests",
          "Input/task",
          "Output/task",
          "USD/task",
          "USD total",
        ],
        cells,
      ),
      'Both models gave the full lowercase site name "clover plain" on investigate-10. The original key expected "plain". Both supplied the correct mean, count and source links. The corrected score accepts either name after replaying every stored turn. No other verdict changed.',
      "The estimated total is USD " +
        (total / 1e6).toFixed(6) +
        ". [List rates](../../models.md) include regional processing. The [ledger](../../ledger.mjs) adds usage tracking and rounds each request up to a microdollar. It ignores cache discounts. Each mean covers all 30 tasks. Times include tool steps, local pacing and all six turns for sessions. Up to three tasks per model ran concurrently, so these times describe this run.",
      "Run `node calibration.mjs` from the hard directory to reproduce the tables from [sanitized records](calibration.jsonl). Each usage entry gives input tokens, output tokens, request bytes and streamed response bytes in that order. The [refusal audit](audit-refusals.jsonl) records the answers and automatic verdicts.",
      "## Paired outcomes across all 30 tasks",
      table(["Outcome", "Count", "Tasks"], paired),
      "Luna missed work-06 by using scalar fields in the first block and leaving pulse distances in milliseconds. The [protocol guide](../../../../../../apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L66-L67) gives microseconds. In the last turn of session-07 Luna correctly reported mass 11 and change 4. It read page 1 with a size of 100 despite the explicit request for the last page with a page size of three. That failure concerns following instructions.",
      "Both models read all six pages on analysis-05 without using a filter. Luna counted 65 matches and Terra counted 73, the correct answer. This task contributes to the headline because the tool supports a filtered total. In this run it also tested arithmetic.",
      "## Analysis answers",
      "The reference uses the requested rounding. The scorer compares each statistic with the unrounded key.",
      table(
        ["Task", "Reference", "Luna", "Terra"],
        tasks
          .filter((t) => t.category === "analysis")
          .map((t) => [
            t.id,
            answer(t, 0),
            ...names.map(
              (name) =>
                records.find((row) => row.model === name && row.id === t.id).analysisAnswer ||
                "No answer",
            ),
          ]),
      ),
      "## Individual tasks",
      table(["Model", "Task", "Verdict", "Seconds", "Requests", "Input", "Output", "USD"], detail),
    ].join("\n\n"),
    { parser: "markdown" },
  ),
);
