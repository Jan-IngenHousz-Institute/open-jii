const { createHash, createHmac, pbkdf2Sync, randomBytes } = require("node:crypto");

function verifier(password) {
  if (!/^[a-zA-Z0-9]{64}$/.test(password)) throw new Error("Invalid Lab owner password");
  const salt = randomBytes(16);
  const key = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const client = createHmac("sha256", key).update("Client Key").digest();
  const stored = createHash("sha256").update(client).digest("base64");
  const server = createHmac("sha256", key).update("Server Key").digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${server}`;
}

async function provision(postgres, connection, platform, owner) {
  if (owner.username !== "instrument_tracking" || !/^openjii_(dev|prod)_db$/.test(platform)) {
    throw new Error("Unexpected database");
  }
  const options = { ...connection, max: 1, onnotice: () => {} };
  const admin = postgres({ ...options, database: platform });
  const lab = postgres({ ...options, database: owner.username, ...owner });
  try {
    await admin`select pg_advisory_lock(hashtext('instrument_tracking'))`;
    if (platform === "openjii_prod_db") {
      const [acl] = await admin`select exists (
        select from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
        where d.datname = current_database() and a.grantee = 0 and a.privilege_type = 'CONNECT'
      ) as public_connect`;
      if (acl.public_connect) throw new Error("Restrict platform CONNECT before provisioning Lab");
    }
    const [existing] = await admin`
      select rolcanlogin, rolconnlimit, rolcreaterole and not (rolsuper or rolcreatedb or rolreplication or rolbypassrls)
        and not exists (select from pg_auth_members where member = r.oid
          and not (roleid::regrole::text = 'equipment_runtime' and admin_option and not inherit_option and not set_option))
        and exists (select from pg_auth_members where roleid = r.oid
          and member = current_user::regrole and admin_option) as safe
      from pg_roles r where rolname = 'instrument_tracking'`;
    const [db] = await admin`select pg_get_userbyid(datdba) as owner from pg_database
      where datname = 'instrument_tracking'`;
    if ((existing && !existing.safe) || (db && db.owner !== owner.username)) {
      throw new Error("Unexpected Lab ownership");
    }
    const [runtime] = await admin`select rolconnlimit, exists (
      select from pg_auth_members m join pg_roles r on r.oid = m.member
      where r.rolname = 'instrument_tracking' and m.roleid = t.oid and m.admin_option
    ) as managed from pg_roles t where rolname = 'equipment_runtime'`;
    if (runtime && (!db || !runtime.managed)) throw new Error("Foreign runtime role");
    if (!existing) {
      await admin`create role instrument_tracking nologin nosuperuser nocreatedb createrole connection limit 10`;
    } else if (existing.rolconnlimit !== 10) {
      await admin`alter role instrument_tracking connection limit 10`;
    }
    if (!db) {
      await admin`grant instrument_tracking to current_user with set true, inherit false`;
      await admin`create database instrument_tracking owner instrument_tracking`;
    }
    await admin.begin(async (sql) => {
      await sql`set local role instrument_tracking`;
      await sql`revoke all on database instrument_tracking from public`;
      await sql`grant connect on database instrument_tracking to instrument_tracking`;
      if (runtime) await sql`grant connect on database instrument_tracking to equipment_runtime`;
    });
    if (!existing?.rolcanlogin) {
      await admin.unsafe(
        `alter role instrument_tracking login password '${verifier(owner.password)}'`,
      );
    }
    await lab`revoke create on schema public from public`;
    if (runtime && runtime.rolconnlimit !== 30) {
      await lab`alter role equipment_runtime connection limit 30`;
    }
    const [extension] = await lab`select trusted from pg_available_extension_versions
      where name = 'btree_gist' and version = (select default_version from pg_available_extensions
        where name = 'btree_gist')`;
    if (!extension?.trusted) throw new Error("Lab requires trusted btree_gist");
  } finally {
    await Promise.all([lab.end(), admin.end()]);
  }
}

module.exports = provision;

async function main() {
  const ca = await fetch(
    "https://truststore.pki.rds.amazonaws.com/eu-central-1/eu-central-1-bundle.pem",
    { redirect: "error", signal: AbortSignal.timeout(15000) },
  );
  if (!ca.ok) throw new Error("Missing RDS trust bundle");
  const { DB_HOST, DB_NAME, DB_CREDENTIALS, LAB_OWNER } = process.env;
  const { username, password } = JSON.parse(DB_CREDENTIALS);
  const owner = JSON.parse(LAB_OWNER);
  await provision(
    require("postgres"),
    {
      host: DB_HOST,
      username,
      password,
      ssl: { ca: await ca.text(), rejectUnauthorized: true },
    },
    DB_NAME,
    { username: owner.username, password: owner.password },
  );
}

if (process.argv[1] === "provision") {
  main().catch(() => {
    console.error("Lab database provisioning failed");
    process.exitCode = 1;
  });
}
