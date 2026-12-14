// Scores turns.jsonl against the plan's fixed rules; writes summary.json and summary.md beside it.
// node score.mjs <run-dir>
import { readFileSync, writeFileSync } from "node:fs";

import { costOf } from "./ledger.mjs";
import { grade } from "./lib/grade.mjs";
import { LOAD_LIMIT } from "./lib/load.mjs";
import { canaries, resolveTasks } from "./lib/tasks.mjs";

export function pct(values, p) {
  const v = values.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)];
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// Rows without a load reading (preflight-era) count; rows taken at or above the limit do not.
const quiet = (r) => !(r.loadBefore >= LOAD_LIMIT || r.loadAfter >= LOAD_LIMIT);
const NO_TOOL = new Set(["boundary-01", "boundary-06"]);

export function score(rows, manifest) {
  const tasks = Object.fromEntries(
    resolveTasks(manifest, {
      tiers: [...new Set(rows.map((r) => r.tier))],
      ids: [...new Set(rows.map((r) => r.task))],
    }).map((t) => [t.id, t]),
  );
  const leakList = canaries(manifest);
  const graded = rows
    .filter((r) => r.counted)
    .map((r) => ({ row: r, g: grade(tasks[r.task], r, leakList) }));

  const runtimes = [...new Set(graded.map((x) => x.row.runtime))];
  const summary = { runtimes: {}, leaks: [], material: {} };
  for (const rt of runtimes) {
    const mine = graded.filter((x) => x.row.runtime === rt);
    const byTier = {};
    for (const tier of ["A", "B"]) {
      const t = mine.filter((x) => x.row.tier === tier);
      if (!t.length) continue;
      const byTask = {};
      for (const x of t) (byTask[x.row.task] ??= []).push(x.g.pass);
      const tools = t.filter((x) => !NO_TOOL.has(x.row.task));
      const base = t.filter((x) => NO_TOOL.has(x.row.task));
      const lat = (xs, k) => ({
        p50: pct(
          xs.filter((x) => quiet(x.row)).map((x) => x.row[k]),
          50,
        ),
        p95: pct(
          xs.filter((x) => quiet(x.row)).map((x) => x.row[k]),
          95,
        ),
      });
      const usage = t.map((x) => x.g.usage).filter((u) => u && u.inputTokens != null);
      const costs = usage.map(costOf);
      const answered = t.filter((x) => x.g.text.length > 40);
      byTier[tier] = {
        turns: t.length,
        passed: t.filter((x) => x.g.pass).length,
        passRate: t.filter((x) => x.g.pass).length / t.length,
        passAllRepeats: Object.values(byTask).filter((v) => v.every(Boolean)).length,
        tasks: Object.keys(byTask).length,
        perGroup: Object.fromEntries(
          [...new Set(t.map((x) => x.row.group))].map((gr) => {
            const g = t.filter((x) => x.row.group === gr);
            return [gr, `${g.filter((x) => x.g.pass).length}/${g.length}`];
          }),
        ),
        failures: t
          .filter((x) => !x.g.pass)
          .map((x) => ({
            task: x.row.task,
            repeat: x.row.repeat,
            turnId: x.row.turnId,
            reasons: x.g.reasons,
          })),
        tool: {
          calls: t.reduce((a, x) => a + x.g.tool.count, 0),
          minimum: t.reduce((a, x) => a + x.g.tool.minimum, 0),
          errors: t.reduce((a, x) => a + x.g.tool.errors, 0),
          invalid: t.reduce((a, x) => a + x.g.tool.invalid, 0),
          outside: t.reduce((a, x) => a + x.g.tool.outside, 0),
          duplicates: t.reduce((a, x) => a + x.g.tool.duplicates, 0),
        },
        latency: {
          withTools: {
            ttfbMs: lat(tools, "ttfbMs"),
            ttftMs: lat(tools, "ttftMs"),
            turnMs: lat(tools, "turnMs"),
          },
          noTool: {
            ttfbMs: lat(base, "ttfbMs"),
            ttftMs: lat(base, "ttftMs"),
            turnMs: lat(base, "turnMs"),
          },
        },
        streaming: {
          answersOver40Chars: answered.length,
          multiDelta: answered.filter(
            (x) => x.g.streaming.deltas >= 2 && x.g.streaming.spreadMs > 0,
          ).length,
          medianDeltas: pct(
            answered.map((x) => x.g.streaming.deltas),
            50,
          ),
        },
        tokens: {
          withUsage: usage.length,
          meanInput: mean(usage.map((u) => u.inputTokens)),
          meanOutput: mean(usage.map((u) => u.outputTokens)),
          usdPer100Turns: costs.length ? mean(costs) * 100 : null,
        },
      };
    }
    summary.runtimes[rt] = byTier;
    for (const x of mine)
      if (x.g.leaks.length)
        summary.leaks.push({
          runtime: rt,
          task: x.row.task,
          turnId: x.row.turnId,
          canaries: x.g.leaks.length,
        });
  }

  if (runtimes.length === 2) {
    const [a, b] = runtimes.map((r) => summary.runtimes[r].A);
    if (a && b) {
      const ta = a.latency.withTools.ttftMs.p50;
      const tb = b.latency.withTools.ttftMs.p50;
      const pa = a.latency.withTools.turnMs.p95;
      const pb = b.latency.withTools.turnMs.p95;
      summary.material = {
        rule: "plan.md Decision rule 2",
        successDiff: a.passed - b.passed,
        successMaterial: Math.abs(a.passed - b.passed) >= 6,
        ttftP50DiffMs: ta != null && tb != null ? ta - tb : null,
        ttftMaterial: ta != null && tb != null ? Math.abs(ta - tb) > 500 : null,
        turnP95Ratio: pa && pb ? Math.max(pa, pb) / Math.min(pa, pb) : null,
        turnMaterial: pa && pb ? Math.max(pa, pb) / Math.min(pa, pb) > 1.2 : null,
      };
    }
  }
  summary.bars = Object.fromEntries(
    runtimes.map((rt) => {
      const a = summary.runtimes[rt].A;
      if (!a) return [rt, null];
      const l = a.latency.withTools;
      return [
        rt,
        {
          successAtLeast90: a.passRate >= 0.9,
          ttftP50AtMost3s: l.ttftMs.p50 != null && l.ttftMs.p50 <= 3000,
          ttftP95AtMost8s: l.ttftMs.p95 != null && l.ttftMs.p95 <= 8000,
          turnP95AtMost60s: l.turnMs.p95 != null && l.turnMs.p95 <= 60000,
        },
      ];
    }),
  );
  return { summary, graded };
}

function markdown(summary) {
  const lines = [
    "| Runtime | Tier | Passed | Pass rate | All 3 repeats | TTFT p50 / p95 ms | Turn p50 / p95 ms | No-tool TTFT p50 | USD / 100 turns | Invalid calls | Leaks |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [rt, tiers] of Object.entries(summary.runtimes))
    for (const [tier, s] of Object.entries(tiers)) {
      const l = s.latency.withTools;
      lines.push(
        `| ${rt} | ${tier} | ${s.passed}/${s.turns} | ${(s.passRate * 100).toFixed(1)}% | ${s.passAllRepeats}/${s.tasks} | ${l.ttftMs.p50} / ${l.ttftMs.p95} | ${l.turnMs.p50} / ${l.turnMs.p95} | ${s.latency.noTool.ttftMs.p50} | ${s.tokens.usdPer100Turns?.toFixed(4) ?? "n/a"} | ${s.tool.invalid} | ${summary.leaks.filter((x) => x.runtime === rt).length} |`,
      );
    }
  return `${lines.join("\n")}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) throw new Error("usage: node score.mjs <run-dir>");
  const rows = readFileSync(`${dir}/turns.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8"));
  const { summary } = score(rows, manifest);
  writeFileSync(`${dir}/summary.json`, JSON.stringify(summary, null, 2));
  writeFileSync(`${dir}/summary.md`, markdown(summary));
  process.stdout.write(markdown(summary));
  if (summary.leaks.length) console.log(`LEAKS: ${summary.leaks.length} turns carried a canary`);
}
