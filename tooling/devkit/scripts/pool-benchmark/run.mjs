import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import postgres from "postgres";

import { loginLocal, writeSessionHeader } from "../../src/commands/login.ts";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const example = join(root, "apps/backend/.env.example");
const { AUTH_SECRET: localAuthSecret } = parseEnv(await readFile(example, "utf8"));
const databaseUrl = "postgres://postgres:postgres@localhost:5462/ea_pool";
const baseUrl = "http://localhost:3062";
const searchTerms = ["chlorophyll", "soil moisture", "wheat drought recovery"];
const sampleTerms = [
  ...searchTerms,
  "fluorescence",
  "water stress",
  "canopy temperature",
  "leaf reflectance",
  "recovery",
  "greenhouse trial",
  "maize leaf reflectance",
  "soil moisture irrigation",
  "photosynthsis",
  "leaf-sensor",
  "leaf-sensor-17",
  "fundamentally absent",
  "experimental plant science",
  "field survey",
  "python",
  "multispeq",
  "research institute",
  "synthetic researcher",
  "station 23",
  "nitrogen uptake",
  "wheat",
  "soybean",
  "dashboard",
  "visualization",
  "protocol",
  "chlorophyll fluorescence greenhouse",
  "root biomass",
];
const searches = searchTerms.map(searchPath);
const lists = ["experiments", "protocols", "macros", "workbooks"].flatMap((resource) =>
  ["", "&search=chlorophyll"].map(
    (filter) => "/api/v1/" + resource + "?page=1&pageSize=20" + filter,
  ),
);
const cheap = [
  "/api/v1/users/me/organizations",
  "/api/v1/notifications/unread-count",
  "/api/v1/recently-opened",
];
const mix = [...searches, ...lists, ...cheap];
const sessionFile = process.env.BENCH_SESSION_FILE;
const pg = postgres(databaseUrl, { max: 1, connection: { application_name: "ea-pool-observer" } });

function searchPath(term) {
  return "/api/v1/search?" + new URLSearchParams({ query: term });
}

function summarize(durations, errors) {
  const sorted = durations.toSorted((a, b) => a - b);
  const percentile = (p) => Math.round(sorted[Math.ceil(sorted.length * p) - 1] * 100) / 100;
  return { p50: percentile(0.5), p90: percentile(0.9), p95: percentile(0.95), errors };
}

async function sessionCookie() {
  const cached =
    sessionFile &&
    (await readFile(sessionFile, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    }));
  if (cached) return cached.trim().replace(/^cookie: /, "");
  const cookie = await loginLocal("researcher@pool-bench.invalid", {
    env: {
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: localAuthSecret,
      NEXT_PUBLIC_API_URL: baseUrl,
      NEXT_PUBLIC_BASE_URL: "http://localhost:3000",
    },
  });
  if (sessionFile) await writeSessionHeader(sessionFile, cookie);
  return cookie;
}

async function startBackend(pool, variant, diagnosticPath) {
  const scratch = await mkdtemp(join(tmpdir(), "ea-pool-backend-"));
  await copyFile(example, join(scratch, ".env"));
  const log = await open(join(scratch, "backend.log"), "w");
  const env = {
    PATH: process.env.PATH,
    DATABASE_URL: databaseUrl + "?application_name=ea-pool-backend",
    DB_POOL_SIZE: String(pool),
    PORT: "3062",
    NEXT_PUBLIC_API_URL: baseUrl,
    POSTHOG_KEY: "",
    POSTHOG_HOST: "http://127.0.0.1:9",
    AWS_ENDPOINT_URL: "http://127.0.0.1:9",
    AWS_LAMBDA_CALIBRATION_SANDBOX_ENDPOINT: "http://127.0.0.1:9",
    AWS_EC2_METADATA_DISABLED: "true",
    LOG_LEVEL: "error",
    BENCH_SEARCH_VARIANT: variant,
    BENCH_OUTPUT: diagnosticPath,
  };
  const child = spawn(
    process.execPath,
    [
      "--env-file=.env",
      "--import",
      join(directory, "backend-preload.mjs"),
      join(root, "apps/backend/dist/main.js"),
    ],
    { cwd: scratch, env, stdio: ["ignore", log.fd, log.fd] },
  );
  const closed = once(child, "close");
  await log.close();
  async function stop() {
    child.kill("SIGTERM");
    const stopped = await Promise.race([
      closed.then(() => true),
      sleep(4000, false, { ref: false }),
    ]);
    if (!stopped) {
      child.kill("SIGKILL");
      await closed;
    }
  }
  try {
    let ready = false;
    for (let i = 0; i < 80 && child.exitCode === null; i++) {
      ready = await fetch(baseUrl + "/health", { signal: AbortSignal.timeout(200) })
        .then(async (response) => {
          await response.arrayBuffer();
          return response.ok;
        })
        .catch(() => false);
      if (ready) break;
      await sleep(100);
    }
    if (!ready) throw new Error("Backend failed its health check");
    return async (keepLogs) => {
      await stop();
      await rm(join(scratch, ".env"));
      if (keepLogs) process.stderr.write("Backend log: " + join(scratch, "backend.log") + "\n");
      else await rm(scratch, { recursive: true });
    };
  } catch (error) {
    await stop();
    throw new Error("Backend startup failed. Local log: " + join(scratch, "backend.log"), {
      cause: error,
    });
  }
}

async function request(path, cookie) {
  const start = performance.now();
  const response = await fetch(baseUrl + path, {
    headers: { cookie },
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  return { status: response.status, duration: performance.now() - start, body };
}

async function preflight(paths, cookie) {
  for (const path of paths) {
    const { status, body } = await request(path, cookie);
    if (status !== 200) throw new Error(path + " returned " + status + ": " + body.slice(0, 250));
  }
}

async function cell(paths, cookie, concurrency, count) {
  const results = [];
  let next = 0;
  const start = performance.now();
  async function worker() {
    while (next < count) {
      const path = paths[next++ % paths.length];
      const result = await request(path, cookie).catch((error) => ({ status: error.name }));
      results.push({ path, ...result });
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  const groups = [
    ["all", results],
    ["search", results.filter(({ path }) => path.startsWith("/api/v1/search?"))],
    ["lists", results.filter(({ path }) => lists.includes(path))],
    ["cheap", results.filter(({ path }) => cheap.includes(path))],
  ];
  return {
    count,
    seconds: Math.round(performance.now() - start) / 1000,
    ...Object.fromEntries(
      groups
        .filter(([, rows]) => rows.length)
        .map(([name, rows]) => [
          name,
          summarize(
            rows.filter((row) => row.status === 200).map((row) => row.duration),
            rows.filter((row) => row.status !== 200).length,
          ),
        ]),
    ),
    errorsByStatus: results.reduce((counts, { status }) => {
      if (status !== 200) counts[status] = (counts[status] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

async function databaseSnapshot() {
  const result = await pg`
    SELECT queryid::text, calls::int, total_exec_time, max_exec_time,
      left(regexp_replace(query, '[[:space:]]+', ' ', 'g'), 240) AS sample
    FROM pg_stat_statements
    WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND query LIKE 'select %'
  `;
  return new Map(result.map((row) => [row.queryid, row]));
}

function databaseDiff(before, after) {
  return [...after.values()]
    .flatMap((row) => {
      const prior = before.get(row.queryid);
      const calls = row.calls - (prior?.calls ?? 0);
      if (!calls) return [];
      const executionMs = row.total_exec_time - (prior?.total_exec_time ?? 0);
      return [{ sample: row.sample, calls, executionMs, meanMs: executionMs / calls }];
    })
    .sort((a, b) => b.executionMs - a.executionMs);
}

async function compare(cookie) {
  const results = {};
  for (const term of sampleTerms) {
    const { status, body } = await request(searchPath(term), cookie);
    if (status !== 200) throw new Error("Comparison failed for " + term + ": " + status);
    results[term] = JSON.parse(body).results.map(({ type, id }) => type + ":" + id);
  }
  return results;
}

async function activityRun(cookie, concurrency) {
  const samples = [];
  const probes = [];
  let running = true;
  const sample = async () => {
    while (running) {
      const [row] = await pg`
        SELECT count(*)::int AS sessions,
          count(*) FILTER (WHERE state = 'active')::int AS active,
          count(*) FILTER (WHERE state = 'active' AND wait_event_type = 'Lock')::int AS locked
        FROM pg_stat_activity WHERE application_name = 'ea-pool-backend'
      `;
      samples.push(row);
      await sleep(2);
    }
  };
  const observer = sample();
  const probe = async () => {
    if (concurrency === 1) return;
    for (let i = 0; i < 30 && running; i++) {
      await sleep(27);
      probes.push(await request(cheap[i % cheap.length], cookie));
    }
  };
  const probing = probe();
  try {
    await cell(searches, cookie, concurrency, 120);
  } finally {
    running = false;
    await Promise.all([observer, probing]);
  }
  return {
    samples: samples.length,
    peakSessions: Math.max(...samples.map((sample) => sample.sessions)),
    peakActive: Math.max(...samples.map((sample) => sample.active)),
    activeSamples: samples.filter((sample) => sample.active > 0).length,
    lockWaitSamples: samples.filter((sample) => sample.locked > 0).length,
    ...(probes.length
      ? {
          probeCount: probes.length,
          probes: summarize(
            probes.map((probe) => probe.duration),
            probes.filter((probe) => probe.status !== 200).length,
          ),
        }
      : {}),
  };
}

async function main(mode, selections) {
  const pools = mode === "mix" ? [1, 3, 5, 10] : [1, 10];
  const prototypes =
    mode === "prototypes" ||
    (mode === "smoke" && selections.some((item) => ["C", "D"].includes(item)));
  const variants = prototypes
    ? [
        ["C", 10],
        ["D", 10],
      ]
    : pools.map((pool) => [pool === 1 ? "A" : "B", pool]);
  const diagnosticPath =
    mode === "mix"
      ? undefined
      : (process.env.BENCH_OUTPUT ?? join(tmpdir(), "ea-pool-diagnostics.jsonl"));
  let cookie;
  for (const [variant, pool] of variants) {
    if (selections.length && !selections.includes(String(pool)) && !selections.includes(variant))
      continue;
    const stopBackend = await startBackend(pool, variant, diagnosticPath);
    let failed = false;
    try {
      cookie ??= await sessionCookie();
      const isMix = mode === "mix";
      const paths = isMix ? mix : searches;
      if (mode === "search") {
        const before = await databaseSnapshot();
        await preflight(paths.slice(0, 1), cookie);
        console.log(
          JSON.stringify({
            kind: "single-postgres",
            variant,
            pool,
            query: searchTerms[0],
            queries: databaseDiff(before, await databaseSnapshot()),
          }),
        );
      }
      await preflight(paths, cookie);
      if (mode === "smoke") continue;
      if (!isMix) {
        console.log(
          JSON.stringify({ kind: "compare", variant, pool, results: await compare(cookie) }),
        );
      }
      for (const concurrency of isMix ? [1, 5, 10, 20] : [1, 5, 10]) {
        await cell(paths, cookie, concurrency, isMix ? 56 : 30);
        const captureStats = variant === "A" || variant === "B";
        const before = captureStats ? await databaseSnapshot() : null;
        const result = await cell(paths, cookie, concurrency, paths.length * (isMix ? 30 : 105));
        console.log(JSON.stringify({ kind: "cell", mode, variant, pool, concurrency, ...result }));
        if (before) {
          const queries = databaseDiff(before, await databaseSnapshot());
          console.log(
            JSON.stringify({ kind: "postgres", mode, variant, pool, concurrency, queries }),
          );
        }
      }
      if (!isMix && (variant === "A" || variant === "B")) {
        const idle = await cell(cheap, cookie, 1, 120);
        console.log(
          JSON.stringify({
            kind: "activity",
            variant,
            pool,
            concurrency: 1,
            ...(await activityRun(cookie, 1)),
          }),
        );
        console.log(
          JSON.stringify({
            kind: "activity",
            variant,
            pool,
            concurrency: 10,
            idleProbes: idle.all,
            ...(await activityRun(cookie, 10)),
          }),
        );
      }
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      await stopBackend(failed);
    }
  }
}

try {
  const [mode = "mix", ...selections] = process.argv.slice(2);
  if (!["mix", "search", "prototypes", "smoke"].includes(mode))
    throw new Error("Unknown benchmark mode");
  await main(mode, selections);
} finally {
  await pg.end();
}
