import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
/** Coordinator-only copy rehearsal. No app server, worker or AWS mutation. */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";
import { z } from "zod";

import { databaseConfig, databaseTimeouts } from "../src/db/config.ts";
import * as schema from "../src/db/schema.ts";
import {
  authoredSeedTables,
  seedPrivacyRegistry,
} from "../src/modules/privacy/infrastructure/repositories/seeds-privacy-registry.server.ts";
import type { SeedLotAttention } from "../src/modules/seeds/core/models/status.ts";
import { parseSeedGateSetting } from "../src/modules/seeds/core/rules/seeds-release-setting.server.ts";
import { deriveSeedLotStock } from "../src/modules/seeds/core/rules/status.ts";

const region = "eu-central-1";
type Environment = Record<string, string | undefined>;
export type AwsRead = (
  service: string,
  operation: string,
  args: readonly string[],
) => Promise<unknown>;
const clusterSchema = z.object({
  DBClusterIdentifier: z.string(),
  DBClusterArn: z.string(),
  Endpoint: z.string(),
  DatabaseName: z.string(),
  Engine: z.string(),
  Status: z.string(),
  StorageEncrypted: z.boolean(),
  VpcSecurityGroups: z.array(z.object({ VpcSecurityGroupId: z.string() })),
  TagList: z.array(z.object({ Key: z.string(), Value: z.string() })),
});
export async function verifySeedRehearsalTarget(env: Environment, readAws: AwsRead) {
  const run = env.RESTORE_DRILL_RUN ?? "";
  const cluster = `jii-instrument-tracking-drill-${run}`;
  const endpoint = env.DB_HOST ?? "";
  if (
    !/^\d+-\d+$/.test(run) ||
    env.RESTORE_DRILL_CLUSTER !== cluster ||
    !new RegExp(`^${cluster}\\.cluster-[a-z0-9]+\\.eu-central-1\\.rds\\.amazonaws\\.com$`).test(
      endpoint,
    ) ||
    endpoint.includes("jii-instrument-tracking-prod") ||
    env.DATABASE_URL ||
    env.DB_SECRET_ARN ||
    env.DB_RUNTIME_PASSWORD ||
    env.DB_NAME !== "instrument_tracking" ||
    env.DB_USER !== "instrument_tracking" ||
    !env.DB_PASSWORD ||
    env.DB_SSL !== "true" ||
    (env.DB_PORT && env.DB_PORT !== "5432") ||
    env.TELEMETRY_SOURCE !== "disabled" ||
    env.SYNC_INTERVAL_MINUTES !== "0" ||
    env.NOTIFICATIONS_DELIVERY !== "disabled" ||
    env.NOTIFICATIONS_EMAIL_ADAPTER !== "disabled" ||
    Object.keys(env).some(
      (key) =>
        /^(AWS_ENDPOINT_URL|PGHOST|PGDATABASE|PGUSER|PGPASSWORD|PGSERVICE|PGOPTIONS|PGSSLMODE)/.test(
          key,
        ) || /DATABRICKS|WEBHOOK|SMTP|SES_/.test(key),
    )
  )
    throw new Error("Refusing rehearsal outside an isolated drill environment");
  if (parseSeedGateSetting(env.SEEDS_PILOT ?? "").mode !== "closed")
    throw new Error("Seeds must be closed for rehearsal");
  const target = z
    .object({ account_id: z.string().regex(/^\d{12}$/) })
    .parse({ account_id: env.RESTORE_DRILL_ACCOUNT_ID });
  const stage = z.enum(["dev", "prod"]).parse(env.RESTORE_DRILL_ENVIRONMENT);
  const parameter = async (path: string, type: "String" | "SecureString"): Promise<unknown> => {
    const name = `/lab/${stage}/${path}`;
    const { Parameter } = z
      .object({
        Parameter: z.object({ Name: z.literal(name), Type: z.literal(type), Value: z.string() }),
      })
      .parse(await readAws("ssm", "get-parameter", ["--name", name, "--with-decryption"]));
    return JSON.parse(Parameter.Value);
  };
  const approval = z
    .object({
      accountId: z.literal(target.account_id),
      databaseSecurityGroup: z.string().regex(/^sg-[a-f0-9]+$/),
    })
    .parse(await parameter(`drill/${run}/request`, "SecureString"));
  const platform = z
    .object({ db_sg: z.string().regex(/^sg-[a-f0-9]+$/) })
    .parse(await parameter("deployment", "String"));
  const identity = z
    .object({ Account: z.string() })
    .parse(await readAws("sts", "get-caller-identity", []));
  if (identity.Account !== target.account_id) throw new Error("Rehearsal AWS account mismatch");
  const { DBClusters } = z
    .object({ DBClusters: z.array(clusterSchema).length(1) })
    .parse(await readAws("rds", "describe-db-clusters", ["--db-cluster-identifier", cluster]));
  const copy = DBClusters[0];
  const tags = Object.fromEntries(copy.TagList.map((tag) => [tag.Key, tag.Value]));
  if (
    copy.DBClusterIdentifier !== cluster ||
    copy.DBClusterArn !== `arn:aws:rds:${region}:${target.account_id}:cluster:${cluster}` ||
    copy.Endpoint !== endpoint ||
    copy.DatabaseName !== "instrument_tracking" ||
    copy.Engine !== "aurora-postgresql" ||
    copy.Status !== "available" ||
    !copy.StorageEncrypted ||
    copy.VpcSecurityGroups.length !== 1 ||
    tags.Project !== "open-jii" ||
    tags.Purpose !== "lab-restore" ||
    tags.LabDrill !== run
  )
    throw new Error("Rehearsal target is not the selected isolated drill cluster");
  const groupId = copy.VpcSecurityGroups[0].VpcSecurityGroupId;
  if (groupId === platform.db_sg || groupId !== approval.databaseSecurityGroup)
    throw new Error("Refusing platform or unapproved database security group");
  const { SecurityGroups } = z
    .object({
      SecurityGroups: z
        .array(
          z.object({
            GroupId: z.string(),
            GroupName: z.literal(`${cluster}-db`),
            Tags: clusterSchema.shape.TagList,
            OwnerId: z.string(),
          }),
        )
        .length(1),
    })
    .parse(await readAws("ec2", "describe-security-groups", ["--group-ids", groupId]));
  if (
    SecurityGroups[0].GroupId !== groupId ||
    !["LabDrill", "Project", "Purpose"].every((key) =>
      SecurityGroups[0].Tags.some(({ Key, Value }) => Key === key && Value === tags[key]),
    ) ||
    SecurityGroups[0].OwnerId !== target.account_id
  )
    throw new Error("Rehearsal target is outside the isolated drill database network");
  return { run, cluster, endpoint, account: target.account_id };
}

export const readAwsMetadata: AwsRead = async (service, operation, args) => {
  const metadata: unknown = JSON.parse(
    execFileSync(
      "aws",
      [service, operation, ...args, "--region", region, "--output", "json", "--no-cli-pager"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 30_000,
        maxBuffer: 1_048_576,
      },
    ),
  );
  return metadata;
};

const migrationFolder = new URL("../drizzle/", import.meta.url);
function expectedPrivacyTables() {
  const names = new Set<string>();
  for (const file of readdirSync(migrationFolder).filter((file) => file.endsWith(".sql"))) {
    const sql = readFileSync(new URL(file, migrationFolder), "utf8");
    for (const match of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"privacy_owner"|privacy_owner)\s*\.\s*(?:"([^"]+)"|([a-z_][a-z_0-9]*))/gi,
    ))
      names.add(match[1] ?? match[2]);
  }
  if (!names.size) throw new Error("Privacy owner inventory is unavailable");
  return names;
}
const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`;
async function liveInventory(tx: postgres.TransactionSql) {
  return tx<{ schema: string; name: string; kind: string; persistence: string }[]>`
  select n.nspname as schema,c.relname as name,c.relkind as kind,c.relpersistence as persistence
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where c.relkind in ('r','p','f') and
   (n.nspname='privacy_owner' or (left(c.relname,5)='seed_' and n.nspname not like 'pg_%'))
  order by n.nspname,c.relname`;
}
async function tableCounts(
  tx: postgres.TransactionSql,
  tables: Awaited<ReturnType<typeof liveInventory>>,
) {
  const counts = [];
  for (const table of tables) {
    if (table.persistence !== "p" || !["r", "p"].includes(table.kind))
      throw new Error("Seed/privacy inventory is not durable cluster-local storage");
    const [row] = await tx.unsafe<{ rows: string }[]>(
      `select count(*)::text as rows from ${identifier(table.schema)}.${identifier(table.name)}`,
    );
    counts.push({ schema: table.schema, name: table.name, rows: row.rows });
  }
  return counts;
}
export async function inspectSeedCopy(client: postgres.Sql) {
  return client.begin("isolation level repeatable read read only", async (tx) => {
    const inventory = await liveInventory(tx);
    const source = new Set(
      Object.values(schema)
        .filter((table) => is(table, PgTable))
        .map(getTableName)
        .filter((name) => name.startsWith("seed_")),
    );
    const registered = new Set(seedPrivacyRegistry.map((entry) => entry.name));
    const actual = new Set(
      inventory.filter((table) => table.schema === "public").map((table) => table.name),
    );
    const privacy = expectedPrivacyTables();
    const actualPrivacy = new Set(
      inventory.filter((table) => table.schema === "privacy_owner").map((table) => table.name),
    );
    const equal = (a: Set<string>, b: Set<string>) =>
      a.size === b.size && [...a].every((value) => b.has(value));
    if (
      !equal(source, registered) ||
      !equal(source, actual) ||
      !equal(privacy, actualPrivacy) ||
      inventory.some((table) => !["public", "privacy_owner"].includes(table.schema))
    )
      throw new Error("Seed/privacy inventory is incomplete or unregistered");
    const columns = await tx<
      { table_name: string; column_name: string }[]
    >`select table_name,column_name from information_schema.columns where table_schema='public' and left(table_name,5)='seed_' and (data_type in ('text','character varying','character','json','jsonb') or (data_type='ARRAY' and udt_name in ('_text','_varchar'))) `;
    for (const column of columns) {
      const entry = seedPrivacyRegistry.find((entry) => entry.name === column.table_name);
      if (!entry || !Object.hasOwn(entry.fields, column.column_name))
        throw new Error("Seed privacy inventory has an unregistered descriptive column");
    }
    const authors = await tx<
      { name: string }[]
    >`select distinct c.relname as name from pg_constraint fk join pg_class c on c.oid=fk.conrelid where fk.contype='f' and fk.confrelid='public.user'::regclass and c.relnamespace='public'::regnamespace and left(c.relname,5)='seed_'`;
    if (
      !equal(new Set(authoredSeedTables.map(getTableName)), new Set(authors.map((row) => row.name)))
    )
      throw new Error("Seed author inventory is incomplete");
    const [mismatch] = await tx<
      { count: string }[]
    >`select count(*)::text as count from public.seed_packets p left join lateral (select id,unit,after_amount from public.seed_stock_movements m where m.organization_id=p.organization_id and m.collection_id=p.collection_id and m.packet_id=p.id order by sequence desc limit 1) last on true where (last.id is null and p.balance is not null) or (last.id is not null and (last.unit<>p.stock_unit or p.balance is distinct from last.after_amount))`;
    const [chain] = await tx<
      { count: string }[]
    >`select count(*)::text as count from (select before_amount,lag(after_amount) over(partition by organization_id,collection_id,packet_id order by sequence) as previous from public.seed_stock_movements) history where before_amount is distinct from previous`;
    if (mismatch.count !== "0" || chain.count !== "0")
      throw new Error("Restored stock projection or history is inconsistent");
    const rows = await tx<
      {
        id: string;
        override: string | null;
        grams: string | null;
        seeds: string | null;
        packet_id: string | null;
        unit: string | null;
        balance: string | null;
      }[]
    >`select l.id,l.low_stock_threshold as override,c.default_low_grams as grams,c.default_low_seeds as seeds,p.id as packet_id,p.stock_unit as unit,p.balance from public.seed_lots l join public.seed_collections c on c.id=l.collection_id and c.organization_id=l.organization_id left join public.seed_packets p on p.lot_id=l.id and p.collection_id=l.collection_id and p.organization_id=l.organization_id order by l.id,p.id`;
    const lots = new Map<
      string,
      {
        override: string | null;
        defaults: { grams: string | null; seeds: string | null };
        packets: { stockUnit: string; balance: string | null }[];
      }
    >();
    let packetsKnown = 0,
      packetsUnknown = 0;
    for (const row of rows) {
      let lot = lots.get(row.id);
      if (!lot) {
        lot = {
          override: row.override,
          defaults: { grams: row.grams, seeds: row.seeds },
          packets: [],
        };
        lots.set(row.id, lot);
      }
      if (row.packet_id && row.unit) {
        lot.packets.push({ stockUnit: row.unit, balance: row.balance });
        if (row.balance === null) packetsUnknown++;
        else packetsKnown++;
      }
    }
    const attention: Record<SeedLotAttention, number> = {
      normal: 0,
      unknown: 0,
      low: 0,
      used_up: 0,
    };
    for (const lot of lots.values())
      attention[deriveSeedLotStock(lot.packets, lot.override, lot.defaults).attention]++;
    return {
      readOnly: true,
      tables: await tableCounts(tx, inventory),
      stock: { packetsKnown, packetsUnknown, lots: attention },
    };
  });
}

export async function rehearseSeedCopy(client: postgres.Sql) {
  const before = await client.begin("isolation level repeatable read read only", async (tx) =>
    tableCounts(tx, await liveInventory(tx)),
  );
  // Same reviewed Drizzle migrations; do not provision or copy a runtime password.
  await migrate(drizzle(client), {
    migrationsFolder: migrationFolder.pathname,
  });
  const report = await inspectSeedCopy(client);
  if (
    before.some((prior) => {
      const after = report.tables.find(
        (table) => table.schema === prior.schema && table.name === prior.name,
      );
      return !after || BigInt(after.rows) < BigInt(prior.rows);
    })
  )
    throw new Error("Rehearsal migrations removed seed/privacy inventory");
  return report;
}

async function main() {
  let client: postgres.Sql | undefined;
  try {
    const selected = await verifySeedRehearsalTarget(process.env, readAwsMetadata);
    const config = databaseConfig(process.env);
    client = postgres(config.url, {
      ...databaseTimeouts(process.env),
      max: 1,
      ssl: {
        ca: readFileSync(config.caFile, "utf8"),
        rejectUnauthorized: true,
      },
      onnotice: () => {},
    });
    const report = await rehearseSeedCopy(client);
    console.info(
      JSON.stringify({
        status: "passed",
        migrations: "completed-on-copy",
        account: selected.account,
        cluster: selected.cluster,
        ...report,
      }),
    );
  } catch {
    console.error(
      "Seeds copy rehearsal refused or failed; keep Seeds closed and review the isolated copy. No data or credentials logged.",
    );
    process.exitCode = 1;
  } finally {
    try {
      await client?.end({ timeout: 5 });
    } catch {
      console.error("Seeds rehearsal connection cleanup failed; review the isolated copy.");
      process.exitCode = 1;
    }
  }
}
if (import.meta.main) await main();
