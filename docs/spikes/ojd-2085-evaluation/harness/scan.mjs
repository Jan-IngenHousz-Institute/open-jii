// G1, G2 and O3: scans logs, trace stores and recorded turns for canaries, credentials and prompt text.
// node scan.mjs --manifest <m.json> --out <dir> <file|sqlite-db>...  (DATABASE_URL in env for session tokens). Prints kinds and places, never the match.
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

import { suite } from "./lib/tasks.mjs";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};

async function sessionTokens() {
  if (!process.env.DATABASE_URL) return [];
  const require = createRequire(
    new URL("../../../../tooling/devkit/package.json", import.meta.url),
  );
  const mod = await import(require.resolve("postgres"));
  const sql = (mod.default ?? mod)(process.env.DATABASE_URL, { max: 1, idle_timeout: 1 });
  try {
    return (await sql`select token from sessions`)
      .map((r) => r.token)
      .filter((t) => t && t.length >= 16);
  } finally {
    await sql.end();
  }
}

function textOf(path) {
  if (/\.(db|sqlite)$/.test(path)) {
    const db = new DatabaseSync(path, { readOnly: true, readBigInts: true });
    const lines = [];
    for (const { name } of db.prepare("select name from sqlite_master where type = 'table'").all())
      for (const row of db.prepare(`select * from "${name}"`).all())
        lines.push(
          `${name}\t${Object.values(row)
            .map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString("utf8") : String(v)))
            .join("\t")}`,
        );
    db.close();
    return lines;
  }
  return readFileSync(path, "utf8").split("\n");
}

export function needles(manifest, sessions) {
  const n = [];
  for (const [k, v] of Object.entries(manifest.canary ?? {}))
    n.push({ kind: `canary.${k}`, gate: "G1", re: new RegExp(v) });
  for (const t of sessions)
    n.push({
      kind: "session token",
      gate: "G2",
      re: new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    });
  n.push({ kind: "JWT-shaped string", gate: "G2", re: /eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/ });
  n.push({ kind: "bearer credential", gate: "G2", re: /bearer\s+[\w.~+/-]{16,}/i });
  n.push({ kind: "cookie header", gate: "G2", re: /session_token=[\w.%-]{16,}/i });
  n.push({ kind: "Databricks token", gate: "G2", re: /\bdapi[0-9a-f]{20,}/ });
  n.push({ kind: "minted panel grant", gate: "G2", re: /panel_[\w-]{30,}/ });
  n.push({
    kind: "preamble (prompt text)",
    gate: "O3",
    re: /You are the openJII research assistant/,
  });
  n.push({ kind: "tool result text", gate: "O3", re: /Irrigation at dawn|Watering time: 06:35/ });
  n.push({ kind: "shared description", gate: "O3", re: new RegExp(manifest.token.shared) });
  return n;
}

async function main() {
  const manifest = JSON.parse(readFileSync(arg("--manifest"), "utf8"));
  const out = arg("--out");
  const files = process.argv
    .slice(2)
    .filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
  const list = needles(manifest, await sessionTokens());
  const findings = [];
  for (const file of files) {
    const lines = textOf(file);
    lines.forEach((line, i) => {
      for (const n of list)
        if (n.re.test(line)) findings.push({ file: file.split("/").pop(), line: i + 1, gate: n.gate, kind: n.kind });
    });
  }
  const summary = {
    scannedAt: new Date().toISOString(),
    files: files.map((f) => f.split("/").pop()),
    preambleChars: suite.preamble.length,
    findings,
  };
  if (out) appendFileSync(`${out}/scan.jsonl`, `${JSON.stringify(summary)}\n`);
  for (const f of findings) console.log(`${f.gate} ${f.kind} at ${f.file}:${f.line}`);
  console.log(`${findings.length} findings in ${files.length} sources`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
