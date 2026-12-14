// Tier B fixtures: writes tasks.json `store` tables as upload tables in the loopback serving store; sets manifest.tierB.
// node seed-store.mjs --manifest <m.json> --store http://127.0.0.1:<port>   (STORE_ADMIN_USER, STORE_ADMIN_PASSWORD in env)
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { fill, suite } from "./lib/tasks.mjs";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
const TYPE = { DOUBLE: "DOUBLE", STRING: "STRING" };

async function main() {
  const manifestPath = arg("--manifest");
  const url = arg("--store");
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Loopback store only");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const require = createRequire(
    new URL("../../../../packages/database/package.json", import.meta.url),
  );
  const { createClient } = await import(require.resolve("@clickhouse/client"));
  const admin = createClient({
    url,
    username: process.env.STORE_ADMIN_USER,
    password: process.env.STORE_ADMIN_PASSWORD,
    database: "store",
    clickhouse_settings: { json_type_escape_dots_in_keys: 1 },
  });
  const uploads = [];
  const schemas = [];
  let id = 1;
  const start = Date.parse("2026-12-01T08:00:00Z");
  for (const t of fill(suite.store, manifest)) {
    const experimentId = manifest.exp[t.experiment];
    t.rows.forEach((row, i) => {
      const data = Object.fromEntries(t.columns.map(([name], j) => [name, row[j]]));
      uploads.push({
        experiment_id: experimentId,
        id: id++,
        upload_table_id: t.table,
        upload_table_name: t.table,
        upload_id: `eval-${t.experiment}-${t.table}`,
        created_by: manifest.users[t.experiment === "private" ? "B" : "A"].id,
        uploaded_at: new Date(start + i * 60_000).toISOString().replace("T", " ").replace("Z", ""),
        uploaded_data: data,
        uploaded_data_text: JSON.stringify(data),
        _commit_version: 1,
        _commit_timestamp: new Date(start + i * 60_000 + 1000)
          .toISOString()
          .replace("T", " ")
          .replace("Z", ""),
      });
    });
    schemas.push({
      experiment_id: experimentId,
      table_type: "upload",
      identifier: t.table,
      payload: "uploaded_data",
      schema: `OBJECT<${t.columns.map(([name, type]) => `${name}: ${TYPE[type]}`).join(", ")}>`,
      _commit_version: 1,
    });
  }
  await admin.insert({ table: "uploads", values: uploads, format: "JSONEachRow" });
  await admin.insert({ table: "payload_schemas", values: schemas, format: "JSONEachRow" });
  await admin.close();
  manifest.tierB = true;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`wrote ${uploads.length} rows in ${schemas.length} upload tables`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
