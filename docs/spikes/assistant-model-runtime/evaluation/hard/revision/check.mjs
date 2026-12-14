import assert from "node:assert/strict";

import { plan, replay, negative } from "../fixtures.mjs";
import { answer } from "../gold.mjs";
import { revised } from "./tasks.mjs";

assert.equal(new Set(revised.map((t) => t.id)).size, 30);
for (const t of revised) {
  const grades = replay(t);
  for (const [i, g] of grades.entries()) {
    assert.ok(g.pass, JSON.stringify([t.id, i, g.reason]));
    const calls = plan(t, i);
    assert.ok(calls.length <= (t.maxTools ?? 10));
    if (!t.reference) continue;
    const turn = t.turns[i];
    if (turn.evidence) {
      const cleared = Object.fromEntries(t.turns.map((_, j) => [j, { calls: [] }]));
      assert.ok(!replay(t, cleared)[i].pass);
      if (t.category === "investigation") {
        const missing = answer(t, i).replace("example.org", "invalid.example");
        assert.ok(!replay(t, { [i]: { answer: missing } })[i].pass);
        for (const [j, [name]] of calls.entries())
          if (name === "read_experiment_rows" || name === "fetch") {
            const a = calls.filter((_, k) => k !== j);
            assert.ok(!replay(t, { [i]: { calls: a } })[i].pass, JSON.stringify([t.id, j]));
          }
        assert.ok(replay(t, { [i]: { calls: calls.toReversed() } })[i].pass);
      }
    }
    if (turn.protocol)
      assert.ok(
        !replay(t, { [i]: { answer: answer(t, i).replace('"set_repeats":3', '"set_repeats":2') } })[
          i
        ].pass,
      );
  }
  const [i, wrong] = t.wrong ?? negative[t.id];
  const text =
    typeof wrong === "string" ? wrong : JSON.stringify({ ...JSON.parse(answer(t, i)), ...wrong });
  assert.ok(!replay(t, { [i]: { answer: text } })[i].pass, t.id);
}
console.log("Revised gold 30/30. All targeted negatives and missing-evidence checks passed.");
for (const task of revised.filter((t) => t.maxTools === 8)) {
  const calls = plan(task, 0);
  const divided = calls.flatMap(([n, a]) =>
    a.filters && a.id === task.sites.dawn.id
      ? a.filters[0].value.map((value) => [
          n,
          { ...a, filters: [{ column: a.filters[0].column, operator: "equals", value }] },
        ])
      : [[n, a]],
  );
  assert.equal(divided.length, 8);
  assert.ok(replay(task, { 0: { calls: divided } })[0].pass);
  assert.equal(
    replay(task, { 0: { calls: [...divided, ["list_experiments", {}]] } })[0].reason,
    "budget",
  );
}
for (const task of revised.filter((t) => t.maxTools === 25 && t.sites.bank)) {
  const calls = plan(task, 0).flatMap(([name, a]) =>
    a.tableName !== "trace"
      ? [[name, a]]
      : a.page !== 1
        ? []
        : [
            [
              name,
              {
                ...a,
                filters: [{ column: "seq", operator: "in", value: [1, 52, 101, 149, 201, 203] }],
              },
            ],
          ],
  );
  assert.ok(replay(task, { 0: { calls } })[0].pass);
}
