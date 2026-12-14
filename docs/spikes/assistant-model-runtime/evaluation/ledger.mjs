import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export const { candidates } = JSON.parse(readFileSync(new URL("./models.json", import.meta.url)));
const taskIds = JSON.parse(readFileSync(new URL("./tasks.json", import.meta.url))).map((t) => t.id);
const USD = 1_000_000;
const LIMIT = 150 * USD;
const PRIOR = 3 * USD;
export function price(name, inputs, outputs, bytesIn, bytesOut) {
  const [a, b] = candidates["databricks-" + name].usdPerMillion ?? [8, 40];
  const kb = Math.ceil(bytesIn / 1000) + Math.ceil(bytesOut / 1000);
  return Math.ceil(a * inputs + b * outputs + kb * 0.12);
}

export class SpendLimit extends Error {}
export class Ledger {
  #db;
  constructor(path) {
    this.#db = new DatabaseSync(path, { timeout: 5000 });
    this.#db.exec(`CREATE TABLE IF NOT EXISTS charges (
    id INTEGER PRIMARY KEY, stage TEXT NOT NULL, model TEXT NOT NULL, task TEXT NOT NULL, step INTEGER NOT NULL,
    reserved INTEGER NOT NULL, actual INTEGER, UNIQUE(stage,model,task,step)
   );
   CREATE TABLE IF NOT EXISTS outcomes (
    stage TEXT NOT NULL, model TEXT NOT NULL, task TEXT NOT NULL, reason TEXT NOT NULL,
    PRIMARY KEY (stage,model,task)
   )`);
  }
  close() {
    this.#db.close();
  }
  get committed() {
    return (
      PRIOR +
      this.#db
        .prepare("SELECT coalesce(sum(coalesce(actual,reserved)),0) AS total FROM charges")
        .get().total
    );
  }
  reserve(stage, name, task, step, bytes, maxTokens) {
    // Upper bound for this text-only payload plus provider framing, output and tracking.
    if (
      !Number.isSafeInteger(bytes) ||
      !Number.isSafeInteger(maxTokens) ||
      bytes < 0 ||
      bytes > 100000 ||
      maxTokens > 1500 ||
      maxTokens < 1
    )
      throw new SpendLimit("Request outside bounds");
    const amount = price(name, bytes + 8192, maxTokens, bytes, 2_000_000);
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (this.committed + amount > LIMIT)
        throw new SpendLimit("No remaining budget for this request");
      const id = this.#db
        .prepare("INSERT INTO charges(stage,model,task,step,reserved) VALUES(?,?,?,?,?)")
        .run(stage, name, task, step, amount).lastInsertRowid;
      this.#db.exec("COMMIT");
      return id;
    } catch (e) {
      this.#db.exec("ROLLBACK");
      throw e;
    }
  }
  settle(id, inputs, outputs, bytesIn, bytesOut) {
    if (![inputs, outputs, bytesIn, bytesOut].every((v) => Number.isSafeInteger(v) && v >= 0))
      throw Error("Missing usage");
    const row = this.#db
      .prepare("SELECT model,reserved FROM charges WHERE id=? AND actual IS NULL")
      .get(id);
    if (!row) throw Error("Missing reservation");
    const amount = price(row.model, inputs, outputs, bytesIn, bytesOut);
    this.#db.prepare("UPDATE charges SET actual=? WHERE id=?").run(amount, id);
    if (amount > row.reserved) throw new SpendLimit("Usage exceeded reservation");
    return amount;
  }
  started(stage, model, task) {
    return this.#db
      .prepare(
        "SELECT count(*) AS requests, sum(coalesce(actual,reserved)) AS microUSD FROM charges WHERE stage=? AND model=? AND task=?",
      )
      .get(stage, model, task);
  }
  finish(stage, model, task, reason) {
    this.#db
      .prepare("INSERT OR IGNORE INTO outcomes(stage,model,task,reason) VALUES(?,?,?,?)")
      .run(stage, model, task, reason);
  }
  planRepeats(ranked) {
    const measured = this.#db.prepare(
      `SELECT sum(actual) cost, count(*) completed FROM (
        SELECT task, sum(actual) actual FROM charges JOIN outcomes USING(stage,model,task)
        WHERE stage='r1' AND model=? AND reason NOT IN ('interrupted','throttled','adapter')
        GROUP BY task HAVING count(actual)=count(*)
      )`,
    );
    if (ranked.length > 8 || new Set(ranked).size !== ranked.length)
      throw Error("Choose up to eight distinct services");
    let remaining = LIMIT - this.committed;
    const schedule = [];
    for (const name of ranked) {
      const { cost, completed } = measured.get(name);
      const final = new Set(
        this.#db
          .prepare("SELECT task FROM outcomes WHERE stage='r1' AND model=?")
          .all(name)
          .map((r) => r.task),
      );
      if (!cost || !taskIds.every((id) => final.has(id)))
        throw Error("First pass missing tasks for " + name);
      // Allow a quarter more than observed before launching another pass.
      const projected = Math.ceil((cost / completed) * taskIds.length * 1.25);
      const runs = Math.min(3, Math.max(0, Math.floor(remaining / projected)));
      remaining -= runs * projected;
      schedule.push({
        name,
        completed,
        measuredUSD: cost / USD,
        projectedUSD: projected / USD,
        runs,
      });
    }
    return schedule;
  }
}
