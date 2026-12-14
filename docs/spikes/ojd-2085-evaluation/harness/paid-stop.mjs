// Real-model Stop (plan: Stop, "once per runtime against the real model"). Paid, through the ledger.
// node paid-stop.mjs --api <url> --manifest <m.json> --out <dir> --ledger <ledger.json>
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { loadavg } from "node:os";

import { reserve, settle } from "./ledger.mjs";
import { signIn } from "./lib/auth.mjs";
import { waitForQuietHost } from "./lib/load.mjs";
import { digest, streamTurn } from "./lib/stream.mjs";

const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
const api = arg("--api");
const manifest = JSON.parse(readFileSync(arg("--manifest"), "utf8"));
const cookie = await signIn(api, manifest.users.A.email);
const message =
  "Instructions: do not use any tool. Question: write about 600 words on how stomatal conductance changes over a day.";

for (const runtime of ["nest", "databricks"]) {
  const id = randomUUID();
  const loadBefore = await waitForQuietHost();
  reserve(arg("--ledger"), id, `paid-stop ${runtime}`);
  const rec = await streamTurn({
    url: `${api}/assistant-spike/stream`,
    cookie,
    body: { message, threadId: `stop-${id}`, runtime },
    abortWhen: { on: "text-delta", afterMs: 500 },
  });
  const d = digest(rec);
  settle(arg("--ledger"), id, d.usage);
  const row = {
    probe: "paid-stop",
    runtime,
    turnId: rec.turnId,
    loadBefore,
    loadAfter: loadavg()[0],
    status: rec.status,
    ttftMs: rec.ttftMs,
    aborted: rec.aborted,
    textChars: d.text.length,
    usageOnClient: d.usage,
  };
  appendFileSync(`${arg("--out")}/paid-stop.jsonl`, `${JSON.stringify(row)}\n`);
  console.log(JSON.stringify(row));
  await new Promise((r) => setTimeout(r, 5000));
}
