import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

import { success } from "../../../../apps/backend/dist/common/utils/fp-utils.js";
import { GlobalSearchUseCase } from "../../../../apps/backend/dist/search/application/use-cases/global-search/global-search.js";
import { db, sql } from "../../../../packages/database/dist/postgres/index.js";
import { flatQuery, makeFlatIndex } from "./flat-search.mjs";
import { captureSearchQueries, unionQuery } from "./union-search.mjs";

if (!process.env.DATABASE_URL?.startsWith("postgres://postgres:postgres@localhost:5462/ea_pool?")) {
  throw new Error("The benchmark preload is only for the isolated local database");
}

const researcher = createHash("md5")
  .update("user:1")
  .digest("hex")
  .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const execute = GlobalSearchUseCase.prototype.execute;
const variant = process.env.BENCH_SEARCH_VARIANT;
const output = process.env.BENCH_OUTPUT;
const trace =
  variant === "C" || (output && variant !== "D") ? captureSearchQueries(db.$client) : null;
const templates = new Map();
let recordedTrace = false;
let flatIndex;

function record(data) {
  if (output)
    appendFileSync(
      output,
      JSON.stringify({ variant, pool: Number(process.env.DB_POOL_SIZE), ...data }) + "\n",
    );
}

GlobalSearchUseCase.prototype.execute = async function (userId, query, limit) {
  if (userId !== researcher) throw new Error("Expected the seeded benchmark researcher");
  const original = () => execute.call(this, userId, query, limit, true);

  if (variant === "C") {
    const key = JSON.stringify([query, limit]);
    if (!templates.has(key)) {
      const { result, queries } = await trace(original);
      if (!result.isSuccess()) return result;
      templates.set(key, unionQuery(queries, limit));
    }
    const { statement, parameters } = templates.get(key);
    const results = await db.$client.unsafe(statement, parameters);
    return success({ results: results.map(({ score, ...row }) => row) });
  }

  if (variant === "D") {
    const statement = flatQuery(query, limit);
    if (!flatIndex) {
      flatIndex = makeFlatIndex(userId);
      record({ kind: "flat-index", ...(await flatIndex) });
      for (const term of ["chlorophyll", "soil moisture", "wheat drought recovery"]) {
        const [plan] = await db.execute(
          sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${flatQuery(term, limit)}`,
        );
        record({ kind: "plan", query: term, plan: plan["QUERY PLAN"][0] });
      }
    }
    await flatIndex;
    return success({ results: await db.execute(statement) });
  }

  if (trace && !recordedTrace) {
    recordedTrace = true;
    const start = performance.now();
    const { result, queries } = await trace(original);
    record({
      kind: "search-trace",
      query,
      useCaseMs: performance.now() - start,
      queries: queries.map(({ type, pid, queuedAt, completeAt }) => ({
        type,
        pid,
        startMs: queuedAt - start,
        endMs: completeAt - start,
      })),
    });
    return result;
  }

  return original();
};
