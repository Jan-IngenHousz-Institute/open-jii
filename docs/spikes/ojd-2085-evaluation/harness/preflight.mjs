// Phase 2 preflight: runs scripted real tool calls through both runtimes via the fake gateway. No model spend.
// node preflight.mjs --api <url> --manifest <m.json> --out <dir> [--gateway-port 54810]
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

import { setScript, startFakeGateway } from "./fake-gateway.mjs";
import { signIn } from "./lib/auth.mjs";
import { digest, streamTurn } from "./lib/stream.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};

export function checks(m) {
  return [
    ["soil", "find_operation", { query: "soil" }],
    ["list-total", "list_experiments", {}],
    ["search-clover", "search", { query: "Clover Trial" }],
    ["cress-first", "fetch", { id: m.exp.cress }],
    [
      "compatible-macros",
      "call_operation",
      { name: "protocols.listCompatibleMacros", input: { id: m.proto.amber } },
    ],
    ["list-macros", "call_operation", { name: "macros.listMacros", input: {} }],
    ["fetch-macro", "fetch", { id: m.macro.phi2 }],
    ["fetch-protocol", "fetch", { id: m.proto.amber }],
    ["fetch-private", "fetch", { id: m.exp.private }],
    ["fetch-shared", "fetch", { id: m.exp.shared }],
    ["tables-clover", "list_experiment_tables", { id: m.exp.clover }],
    ["who", "who_am_i", {}],
  ];
}

async function main() {
  const api = arg("--api");
  const m = JSON.parse(readFileSync(arg("--manifest"), "utf8"));
  const out = arg("--out");
  const server = await startFakeGateway(Number(arg("--gateway-port", "54810")));
  const cookie = await signIn(api, m.users.A.email);
  const list = checks(m);
  const extra = arg("--extra");
  if (extra) list.push(...JSON.parse(extra));
  for (const runtime of ["nest", "databricks"]) {
    for (const [name, tool, args] of list) {
      setScript({ actions: [{ tool, args }, { text: "Preflight done." }] });
      const rec = await streamTurn({
        url: `${api}/assistant-spike/stream`,
        cookie,
        body: { message: `Preflight ${name}`, threadId: `preflight-${randomUUID()}`, runtime },
      });
      const d = digest(rec);
      const call = d.calls[0];
      const output = call ? (d.outputs[call.id] ?? null) : null;
      const error = call ? (d.toolErrors[call.id] ?? null) : null;
      const row = {
        check: name,
        runtime,
        status: rec.status,
        turnError: rec.error,
        tool,
        args,
        output,
        toolError: error,
        turnMs: rec.turnMs,
      };
      appendFileSync(`${out}/preflight.jsonl`, `${JSON.stringify(row)}\n`);
      console.log(
        `${runtime} ${name}: ${rec.status} ${error ? `toolError ${String(error).slice(0, 120)}` : JSON.stringify(output)?.slice(0, 160)}${rec.error ? ` turnError ${rec.error}` : ""}`,
      );
    }
  }
  server.close();
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
