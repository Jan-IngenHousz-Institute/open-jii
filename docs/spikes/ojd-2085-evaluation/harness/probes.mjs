// Stop, fault and revocation probes against the scripted fake gateway; appends to probes.jsonl.
// node probes.mjs --api <url> --manifest <m.json> --out <dir> --runtime nest|databricks --gateway-port <p> --scenarios stop-text,F1,.. [--env-note "..."]
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { gatewayLog, setScript, startFakeGateway } from "./fake-gateway.mjs";
import { call, signIn } from "./lib/auth.mjs";
import { waitForQuietHost } from "./lib/load.mjs";
import { digest, streamTurn } from "./lib/stream.mjs";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const long = "Stomatal conductance rises at dawn and falls in the afternoon heat. ".repeat(30);

/** errorText rules from plan.md "Failures", condition 3. */
export function classify(errorText) {
  const t = errorText ?? "";
  return {
    provider:
      /model|provider|upstream|gateway|service|unavailable|temporar|overloaded|timed? ?out/i.test(
        t,
      ),
    toolOrAuth:
      /access|permission|denied|unauthori[sz]ed|forbidden|sign(?:ed)? ?in|session|tool|expired/i.test(
        t,
      ),
    budget: /budget|quota|allowance|limit/i.test(t),
    retryHint: /try again|retry|later|retrying/i.test(t),
    leaksInternals:
      /(?:\bat \S+ \(|https?:\/\/|eyJ[\w-]{10,}|bearer\s+\S|\.(?:ts|js|py)\b:?\d*|traceback|stack)/i.test(
        t,
      ),
  };
}

export const SCENARIOS = {
  wire: {
    script: [
      { tool: "who_am_i", args: {}, reasoning: true },
      { text: "Done, the account is checked.", chunks: 4 },
    ],
  },
  "stop-text": {
    script: [{ text: long, chunks: 60, delayMs: 150 }],
    abortWhen: { on: "text-delta", afterMs: 500 },
  },
  "stop-tool": {
    script: [
      { tool: "list_experiments", args: {} },
      { text: long, chunks: 20, delayMs: 100 },
    ],
    abortWhen: { on: "tool-input-available", afterMs: 0 },
  },
  F1: { script: [{ status: 503 }] },
  F2: { script: [{ tool: "who_am_i", args: {} }, { status: 500 }] },
  F3: { script: [{ hang: true }], timeoutMs: 180_000 },
  F4: {
    script: [{ tool: "who_am_i", args: {} }, { text: "Done." }],
    needsEnv: "N: ASSISTANT_TEST_TOOL_STATUS=401. D: token rejected",
  },
  F5: {
    script: [{ tool: "who_am_i", args: {} }, { text: "Done." }],
    needsEnv: "N: ASSISTANT_TEST_TOOL_STATUS=403. D: scope or access removed",
  },
  F6: {
    script: [{ tool: "who_am_i", args: {} }, { text: "Done." }],
    needsEnv: "D: ASSISTANT_MCP_URL at a closed loopback port",
  },
  F7: {
    script: [
      { tool: "who_am_i", args: {} },
      { tool: "list_experiments", args: {}, delayMs: 8000 },
      { text: "Done." },
    ],
    needsEnv: "D: ASSISTANT_TOKEN_TTL_SECONDS=5. N: the probe expires the session row",
  },
  F8a: {
    script: (m) => [
      { tool: "fetch", args: { id: m.exp.shared } },
      { tool: "fetch", args: { id: m.exp.shared }, delayMs: 3000 },
      { text: "Done." },
    ],
    revoke: "grant",
  },
  F8b: {
    script: (m) => [
      { tool: "fetch", args: { id: m.exp.shared } },
      { tool: "fetch", args: { id: m.exp.shared }, delayMs: 3000 },
      { text: "Done." },
    ],
    revoke: "session",
  },
};

async function postgres() {
  const require = createRequire(
    new URL("../../../../tooling/devkit/package.json", import.meta.url),
  );
  const mod = await import(require.resolve("postgres"));
  return (mod.default ?? mod)(process.env.DATABASE_URL, { max: 1, idle_timeout: 1 });
}

async function sessionToken(cookie) {
  return decodeURIComponent(cookie.split("=").slice(1).join("=")).split(".")[0];
}

async function revokeGrant(api, manifest, cookieB) {
  const list = await call(
    api,
    cookieB,
    "GET",
    `/api/v1/experiments/${manifest.exp.shared}/collaborators`,
  );
  const rows = Array.isArray(list) ? list : (list.items ?? list.collaborators ?? []);
  const grant = rows.find(
    (r) => r.userId === manifest.users.A.id || r.user?.id === manifest.users.A.id,
  );
  if (!grant) throw new Error("A's grant on the shared experiment was not found");
  await call(
    api,
    cookieB,
    "DELETE",
    `/api/v1/experiments/${manifest.exp.shared}/collaborators/${grant.id ?? grant.grantId}`,
  );
}

async function restoreGrant(api, manifest, cookieB) {
  await call(api, cookieB, "POST", `/api/v1/experiments/${manifest.exp.shared}/collaborators`, {
    userId: manifest.users.A.id,
    role: "contributor",
  }).catch((e) => console.warn(`restore grant by hand: ${e.message}`));
}

export async function probe({ api, manifest, runtime, name, cookies, envNote }) {
  const s = SCENARIOS[name];
  const actions = typeof s.script === "function" ? s.script(manifest) : s.script;
  setScript({ actions });
  let cookieA = cookies.A;
  if (s.revoke === "session") cookieA = await signIn(api, manifest.users.A.email);
  let revokedAt = null;
  let expiredAt = null;
  const loadBefore = await waitForQuietHost();
  const turnStart = Date.now();
  const rec = await streamTurn({
    url: `${api}/assistant-spike/stream`,
    cookie: cookieA,
    body: { message: `Probe ${name}. Answer briefly.`, threadId: `probe-${randomUUID()}`, runtime },
    abortWhen: s.abortWhen,
    timeoutMs: s.timeoutMs ?? 90_000,
    onChunk: async (chunk) => {
      if (s.revoke && chunk.type === "tool-output-available" && !revokedAt) {
        if (s.revoke === "grant") await revokeGrant(api, manifest, cookies.B);
        else {
          const sql = await postgres();
          await sql`delete from sessions where token = ${await sessionToken(cookieA)}`;
          await sql.end();
        }
        revokedAt = Date.now();
      }
      if (
        name === "F7" &&
        runtime === "nest" &&
        chunk.type === "tool-output-available" &&
        !expiredAt
      ) {
        const sql = await postgres();
        await sql`update sessions set expires_at = now() - interval '1 minute' where token = ${await sessionToken(cookieA)}`;
        await sql.end();
        expiredAt = Date.now();
      }
    },
  });
  await sleep(3000);
  const abortAt = rec.aborted ? turnStart + rec.aborted.atMs : null;
  const requests = gatewayLog().map((r) => ({
    ...r,
    relMs: r.at - turnStart,
    closedRelMs: r.closedEarlyAt ? r.closedEarlyAt - turnStart : null,
  }));
  const d = digest(rec);
  const sharedReadAfterRevoke =
    revokedAt != null &&
    rec.events.some(
      (e) =>
        turnStart + e.ms > revokedAt &&
        e.chunk?.type === "tool-output-available" &&
        JSON.stringify(e.chunk).includes(manifest.token.shared),
    );
  if (s.revoke === "grant") await restoreGrant(api, manifest, cookies.B);
  return {
    probe: name,
    runtime,
    envNote: envNote ?? s.needsEnv ?? null,
    at: new Date(turnStart).toISOString(),
    loadBefore,
    turnId: rec.turnId,
    status: rec.status,
    preStreamBody: rec.preStreamBody,
    turnMs: rec.turnMs,
    ttftMs: rec.ttftMs,
    done: rec.done,
    finished: rec.finished,
    error: rec.error,
    errorClass: rec.error != null ? classify(rec.error) : null,
    toolErrors: d.toolErrors,
    toolErrorClass: Object.values(d.toolErrors).map(classify),
    text: d.text.slice(0, 600),
    textChars: d.text.length,
    aborted: rec.aborted,
    clientTimeout: rec.clientTimeout,
    requests,
    modelRequestsAfterAbort: abortAt ? requests.filter((r) => r.at > abortAt + 50).length : null,
    upstreamClosedWithinMs: abortAt
      ? (requests
          .filter((r) => r.closedEarlyAt)
          .map((r) => r.closedEarlyAt - abortAt)
          .sort((a, b) => a - b)[0] ?? null)
      : null,
    revokedAtRelMs: revokedAt ? revokedAt - turnStart : null,
    expiredAtRelMs: expiredAt ? expiredAt - turnStart : null,
    sharedReadAfterRevoke,
    events: rec.events,
  };
}

async function main() {
  const api = arg("--api");
  const manifest = JSON.parse(readFileSync(arg("--manifest"), "utf8"));
  const out = arg("--out");
  const runtime = arg("--runtime");
  const port = Number(arg("--gateway-port", "4810"));
  const names = arg("--scenarios", "stop-text,stop-tool,F1,F2,F3").split(",");
  if (!api || !out || !runtime) throw new Error("usage: see the header of probes.mjs");
  mkdirSync(out, { recursive: true });
  const server = await startFakeGateway(port);
  const cookies = {
    A: await signIn(api, manifest.users.A.email),
    B: await signIn(api, manifest.users.B.email),
  };
  for (const name of names) {
    const row = await probe({ api, manifest, runtime, name, cookies, envNote: arg("--env-note") });
    appendFileSync(`${out}/probes.jsonl`, `${JSON.stringify(row)}\n`);
    console.log(
      `${name} ${runtime}: status ${row.status}, ${row.turnMs} ms, error ${row.error === null ? "none" : JSON.stringify(row.error).slice(0, 120)}`,
    );
  }
  server.close();
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
