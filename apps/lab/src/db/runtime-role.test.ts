import { afterAll, beforeAll, expect, it } from "vitest";

import { testDatabase } from "../testing/database.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase(2, true);
});
afterAll(async () => {
  await store?.dispose();
});
it("connects as the runtime login without ownership, elevated attributes or memberships", async () => {
  const [identity] = await store.client`select current_user, session_user`;
  expect(identity).toEqual({
    current_user: "equipment_runtime",
    session_user: "equipment_runtime",
  });
  const [role] =
    await store.client`select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname=current_user`;
  expect(Object.values(role)).toEqual([false, false, false, false, false]);
  expect(
    await store.client`select 1 from pg_auth_members where member=current_user::regrole`,
  ).toHaveLength(0);
  expect(
    await store.client`select 1 from pg_class where relowner=current_user::regrole`,
  ).toHaveLength(0);
});
it.each([
  "ALTER TABLE public.assets ADD COLUMN compromised text",
  "DROP TABLE public.events",
  "TRUNCATE public.events",
  "TRUNCATE public.session",
  "ALTER TABLE public.events DISABLE TRIGGER events_append_only",
  "ALTER TABLE public.assets DISABLE TRIGGER ALL",
  "UPDATE public.events SET kind='forged'",
  "DELETE FROM public.events",
  "CREATE TABLE public.compromised (id integer)",
  "CREATE TEMP TABLE compromised (id integer)",
  "CREATE SCHEMA compromised",
  "CREATE ROLE compromised",
  "SET session_replication_role = replica",
  "SELECT * FROM drizzle.__drizzle_migrations",
])("denies %s with a privilege error", async (query) => {
  await expect(store.client.unsafe(query)).rejects.toMatchObject({
    code: "42501",
  });
});
it("grants future owner-created app tables DML without DDL or private-schema access", async () => {
  await store.inspect`CREATE TABLE public.future_app_data (id integer generated always as identity primary key, value text)`;
  await store.inspect`CREATE SCHEMA private_migration`;
  await store.inspect`CREATE TABLE private_migration.internal_data (id integer)`;
  try {
    const [row] =
      await store.client`INSERT INTO public.future_app_data (value) VALUES ('before') RETURNING id`;
    await store.client`UPDATE public.future_app_data SET value='after' WHERE id=${row.id}`;
    expect(await store.client`SELECT value FROM public.future_app_data`).toEqual([
      { value: "after" },
    ]);
    await store.client`DELETE FROM public.future_app_data WHERE id=${row.id}`;
    await expect(store.client`TRUNCATE public.future_app_data`).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      store.client`ALTER TABLE public.future_app_data ADD COLUMN forbidden text`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(store.client`SELECT * FROM private_migration.internal_data`).rejects.toMatchObject(
      { code: "42501" },
    );
    await expect(store.client`UPDATE public.events SET kind='forged'`).rejects.toMatchObject({
      code: "42501",
    });
  } finally {
    await store.inspect`DROP TABLE public.future_app_data`;
    await store.inspect`DROP SCHEMA private_migration CASCADE`;
  }
});

it("cannot assume the owner or grant itself event mutation privileges", async () => {
  const [owner] = await store.inspect`select quote_ident(current_user) as name`;
  await expect(store.client.unsafe(`SET ROLE ${owner.name}`)).rejects.toMatchObject({
    code: "42501",
  });
  // PostgreSQL can warn rather than throw for an ineffective GRANT.
  await store.client`GRANT UPDATE ON public.events TO equipment_runtime`;
  const [privilege] =
    await store.client`select has_table_privilege(current_user, 'public.events', 'UPDATE') as allowed`;
  expect(privilege.allowed).toBe(false);
});
