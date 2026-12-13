import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import provision from "../provision.cjs";

const lab = resolve(process.env.LAB_SOURCE || "../../../../apps/lab");
const fromLab = createRequire(resolve(lab, "package.json"));
const postgres = fromLab("postgres");
const { drizzle } = fromLab("drizzle-orm/postgres-js");
const { migrate } = fromLab("drizzle-orm/postgres-js/migrator");
const { provisionRuntimePassword } = await import(
  pathToFileURL(resolve(lab, "src/db/runtime-role.server.ts"))
);
const password = () => randomBytes(32).toString("hex");
const options = { host: "127.0.0.1", port: Number(process.argv[2]), max: 1, onnotice: () => {} };
const platform = "openjii_dev_db";
const admin = { ...options, username: "openjii_dev_admin", password: password() };
const owner = { username: "instrument_tracking", password: password() };
const runtime = { username: "equipment_runtime", password: password() };
const clients = [];
function connect(credentials, database) {
  const client = postgres({ ...options, ...credentials, database });
  clients.push(client);
  return client;
}
const root = connect({ username: "postgres", password: process.env.LAB_TEST_PASSWORD }, "postgres");
const master = connect(admin, platform);
const writer = connect(owner, owner.username);
try {
  const [version] = await root`show server_version_num`;
  assert.equal(Math.floor(Number(version.server_version_num) / 10000), 16);
  await root.unsafe(
    `create role openjii_dev_admin login createdb createrole nosuperuser password '${admin.password}'`,
  );
  await root`create database openjii_dev_db owner openjii_dev_admin`;
  await root`create database openjii_prod_db owner openjii_dev_admin`;
  await assert.rejects(
    provision(postgres, admin, "openjii_prod_db", owner),
    /Restrict platform CONNECT/,
  );
  assert.equal((await root`select from pg_roles where rolname = 'instrument_tracking'`).length, 0);
  await root`create role unrelated_role login`;
  await master`create table platform_only (id integer)`;
  await provision(postgres, admin, platform, owner);
  const probe = connect(owner, platform);
  await assert.rejects(probe`select * from platform_only`, { code: "42501" });
  await probe.end();
  const child = { username: "lab_child", password: password() };
  await writer.unsafe(`create role lab_child login password '${child.password}'`);
  const childProbe = connect(child, platform);
  await assert.rejects(childProbe`select * from platform_only`, { code: "42501" });
  await childProbe.end();
  await assert.rejects(writer`grant pg_read_all_data to instrument_tracking`, { code: "42501" });
  await assert.rejects(writer`create role elevated_db createdb`, { code: "42501" });
  await assert.rejects(writer`create role elevated_rls bypassrls`, { code: "42501" });
  await assert.rejects(writer`grant openjii_dev_admin to lab_child`, { code: "42501" });
  await assert.rejects(writer`grant unrelated_role to lab_child`, { code: "42501" });
  for (const login of [owner, child]) {
    const template = connect(login, "template1");
    await template`select 1`;
    await assert.rejects(template`create table public.lab_probe(id int)`, { code: "42501" });
    await assert.rejects(template`create schema lab_probe`, { code: "42501" });
    await template.end();
  }
  function access(...args) {
    return execFileSync(
      "psql",
      [
        "-X",
        "-At",
        "-h",
        options.host,
        "-p",
        String(options.port),
        "-U",
        admin.username,
        "-d",
        platform,
        ...args,
        "-f",
        "../platform-access.sql",
      ],
      { encoding: "utf8", env: { ...process.env, PGPASSWORD: admin.password } },
    );
  }
  assert.match(access(), /instrument_tracking\|t\|f\|t/);
  const canConnect = async () =>
    (
      await master`select has_database_privilege('instrument_tracking',
    'openjii_dev_db', 'CONNECT') as allowed`
    )[0].allowed;
  assert.equal(await canConnect(), true);
  const approved = "approved_database=openjii_dev_db";
  const accepted = 'accept_losses=["instrument_tracking","lab_child"]';
  for (const args of [
    ["-v", approved],
    ["-v", approved, "-v", accepted],
    [
      "-v",
      "approved_database=openjii_prod_db",
      "-v",
      'accept_losses=["instrument_tracking","lab_child","unrelated_role"]',
    ],
  ]) {
    assert.throws(
      () => access(...args),
      (error) => error.status === 3 && /do not match preview/.test(error.stderr),
    );
    assert.equal(await canConnect(), true);
  }
  await master`grant connect on database openjii_dev_db to unrelated_role`;
  access("-v", approved, "-v", accepted);
  assert.equal(
    (
      await master`select has_database_privilege('unrelated_role','openjii_dev_db','CONNECT') as allowed`
    )[0].allowed,
    true,
  );
  assert.equal(await canConnect(), false);
  await assert.rejects(connect(owner, platform)`select 1`, { code: "42501" });
  await assert.rejects(connect(child, platform)`select * from platform_only`, { code: "42501" });
  await assert.rejects(provision(postgres, admin, platform, owner), /Unexpected Lab ownership/);
  await writer`drop role lab_child`;
  await assert.rejects(writer`alter role unrelated_role nologin`, { code: "42501" });
  await assert.rejects(writer`alter role openjii_dev_admin nologin`, { code: "42501" });
  const migrationsFolder = resolve(lab, "drizzle");
  await migrate(drizzle(writer), { migrationsFolder });
  const journal = JSON.parse(readFileSync(resolve(migrationsFolder, "meta/_journal.json")));
  const [{ count }] = await writer`select count(*)::int from drizzle.__drizzle_migrations`;
  assert.equal(count, journal.entries.length);
  const [extension] =
    await writer`select extowner::regrole::text as owner from pg_extension where extname='btree_gist'`;
  assert.equal(extension.owner, owner.username);
  await provisionRuntimePassword(writer, runtime.password);
  const verifier = async () =>
    (await root`select rolpassword from pg_authid where rolname = 'equipment_runtime'`)[0]
      .rolpassword;
  const initialVerifier = await verifier();
  await provision(postgres, admin, platform, owner);
  assert.ok(
    (await verifier()) === initialVerifier,
    "Setting the connection limit changed the verifier",
  );
  const limits = await root`select rolname, rolconnlimit from pg_roles
    where rolname in ('instrument_tracking','equipment_runtime')`;
  assert.deepEqual(Object.fromEntries(limits.map((r) => [r.rolname, r.rolconnlimit])), {
    instrument_tracking: 10,
    equipment_runtime: 30,
  });
  const snapshot =
    () => root`select r.oid, rolname, rolpassword, rolconnlimit, datacl, datdba from pg_authid r
    cross join pg_database where datname in ('instrument_tracking','openjii_dev_db')
    and rolname in ('instrument_tracking','equipment_runtime') order by r.oid, datname`;
  const before = await snapshot();
  await root`revoke connect on database openjii_prod_db from public`;
  await provision(postgres, admin, "openjii_prod_db", owner);
  assert.ok(
    JSON.stringify(await snapshot()) === JSON.stringify(before),
    "Repeat provisioning changed roles or ACLs",
  );
  const app = connect(runtime, owner.username);
  const [attributes] =
    await app`select rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or
    rolreplication or rolbypassrls or rolinherit) and not exists (
      select from pg_auth_members where member = r.oid
    ) and not has_database_privilege(current_database(), 'TEMP')
      and not has_schema_privilege('public', 'CREATE') as restricted from pg_roles r where rolname = current_user`;
  assert.equal(attributes.restricted, true);
  await app`select 1 from public.events limit 0`;
  await assert.rejects(app`delete from public.events where false`, { code: "42501" });
  await assert.rejects(connect(runtime, platform)`select 1`, { code: "42501" });
  assert.equal(
    (
      await master`select has_database_privilege('unrelated_role','instrument_tracking','CONNECT') as allowed`
    )[0].allowed,
    false,
  );
  console.log(
    `PostgreSQL 16: ${count} Lab migrations, btree_gist, role boundaries and reprovisioning passed`,
  );
} finally {
  await Promise.all(clients.map((client) => client.end()));
}
