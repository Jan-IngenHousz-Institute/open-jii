// Drives both runtimes through POST /assistant-spike/stream and appends raw turns to turns.jsonl.
// node run.mjs --api <url> --manifest <m.json> --out <dir> [--runtimes nest,databricks] [--repeats 3] [--tiers A,B] [--tasks id,..] [--order-seed 2085] [--fake-model: skip the ledger]
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";

import { reserve, settle } from "./ledger.mjs";
import { signIn } from "./lib/auth.mjs";
import { waitForQuietHost } from "./lib/load.mjs";
import { digest, streamTurn } from "./lib/stream.mjs";
import { message, resolveTasks } from "./lib/tasks.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function schedule(tasks, runtimes, repeats, seed) {
  const rand = rng(seed);
  const plan = [];
  for (let r = 1; r <= repeats; r++) {
    const order = [...tasks];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((task, i) => {
      const rts = (i + r) % 2 === 0 ? runtimes : [...runtimes].reverse();
      for (const runtime of rts) plan.push({ task, runtime, repeat: r });
    });
  }
  return plan;
}

function sha(ref) {
  try {
    return execSync(`git rev-parse --short=12 ${ref}`, { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

export async function runPlan({ api, manifest, out, plan, paid, label, cookies, ledgerPath }) {
  mkdirSync(out, { recursive: true });
  const file = `${out}/turns.jsonl`;
  const ledger = ledgerPath ?? `${out}/ledger.json`;
  const shas = {
    evaluation: sha("HEAD"),
    nest: sha("spike/nestjs-ai-agent-loop"),
    databricks: sha("spike/ojd-2085-databricks-agent-runtime"),
  };
  const secrets = Object.values(cookies).map((c) => c.split("=").slice(1).join("="));
  let n = 0;
  for (const { task, runtime, repeat } of plan) {
    n++;
    const who = task.as ?? "A";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const id = randomUUID();
      const loadBefore = await waitForQuietHost();
      if (paid) reserve(ledger, id, `${task.id} ${runtime} r${repeat} a${attempt}`);
      const rec = await streamTurn({
        url: `${api}/assistant-spike/stream`,
        cookie: cookies[who],
        body: { message: message(task), threadId: `eval-${id}`, runtime },
      });
      const d = digest(rec);
      if (paid) settle(ledger, id, d.usage);
      const retryable = rec.status === 503 || !!rec.transportError;
      const row = {
        run: label,
        id,
        task: task.id,
        tier: task.tier,
        group: task.group,
        runtime,
        repeat,
        attempt,
        counted: !(retryable && attempt === 1),
        as: who,
        loadBefore,
        loadAfter: loadavg()[0],
        shas,
        ...rec,
      };
      const line = JSON.stringify(row);
      if (secrets.some((s) => s && line.includes(s)))
        throw new Error(`Turn ${id} contains a session cookie; not written`);
      appendFileSync(file, `${line}\n`);
      console.log(
        `${n}/${plan.length} ${task.id} ${runtime} r${repeat}${attempt > 1 ? " retry" : ""} ${rec.status} ${rec.turnMs}ms${rec.error ? ` error` : ""}`,
      );
      if (!retryable) break;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  return file;
}

async function main() {
  const api = arg("--api");
  const manifestPath = arg("--manifest");
  const out = arg("--out");
  if (!api || !manifestPath || !out) throw new Error("usage: see the header of run.mjs");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const tiers = arg("--tiers", "A").split(",");
  if (tiers.includes("B") && !manifest.tierB)
    throw new Error("Tier B was not seeded; see the plan's drop rule");
  const ids = arg("--tasks") ? arg("--tasks").split(",") : null;
  const tasks = resolveTasks(manifest, { tiers, ids });
  const runtimes = arg("--runtimes", "nest,databricks").split(",");
  const repeats = Number(arg("--repeats", "3"));
  const seed = Number(arg("--order-seed", "2085"));
  const cookies = {};
  for (const [k, u] of Object.entries(manifest.users)) cookies[k] = await signIn(api, u.email);
  const plan = schedule(tasks, runtimes, repeats, seed);
  console.log(
    `${tasks.length} tasks x ${runtimes.length} runtimes x ${repeats} = ${plan.length} turns, order seed ${seed}`,
  );
  await runPlan({
    api,
    manifest,
    out,
    plan,
    paid: !process.argv.includes("--fake-model"),
    label: arg("--label", out.split("/").at(-1)),
    cookies,
    ledgerPath: arg("--ledger"),
  });
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
