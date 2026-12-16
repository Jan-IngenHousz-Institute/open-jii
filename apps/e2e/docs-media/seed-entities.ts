import postgres from "postgres";

import { assertSafeFixtureDatabase, databaseUrl, seedEmail } from "../helpers.ts";

/**
 * Shots address seeded entities by name so the manifest stays readable and
 * survives a reseed; only the lookup knows about identifiers.
 */
async function lookup(query: (sql: postgres.Sql) => Promise<{ id: string }[]>): Promise<string> {
  const sql = postgres(databaseUrl, { connect_timeout: 2, idle_timeout: 1, max: 1 });
  try {
    const id = (await query(sql)).at(0)?.id;
    if (!id) throw new Error("No seeded row matched");
    return id;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

export const organizationId = (name: string): Promise<string> =>
  lookup((sql) => sql<{ id: string }[]>`select id from organizations where name = ${name} limit 1`);

export const experimentId = (name: string): Promise<string> =>
  lookup((sql) => sql<{ id: string }[]>`select id from experiments where name = ${name} limit 1`);

export const workbookId = (name: string): Promise<string> =>
  lookup((sql) => sql<{ id: string }[]>`select id from workbooks where name = ${name} limit 1`);

export const protocolId = (name: string): Promise<string> =>
  lookup((sql) => sql<{ id: string }[]>`select id from protocols where name = ${name} limit 1`);

/**
 * A workbook the seed user owns that carries no published version, so cells can
 * be added and abandoned during a capture without producing a new version.
 */
export const protocolWorkbookId = (): Promise<string> =>
  lookup(
    (sql) => sql<{ id: string }[]>`
      select w.id
      from workbooks w
      join users u on u.id = w.created_by
      left join workbook_versions v on v.workbook_id = w.id
      where u.email = ${seedEmail}
      group by w.id, w.name
      having count(v.id) = 0
      order by w.name
      limit 1
    `,
  );

/** ORCID's own fictional example record, read live from the public API. */
export const EXAMPLE_ORCID_ID = "0000-0002-1825-0097";

// Kept until its row is gone, so a clean-up that failed can be tried again.
let connectedOrcidAccountId: string | null = null;

/**
 * Connects the example record to the seed account for one shot. A seed account that already has
 * ORCID connected stops the shot, which would otherwise read that account's own record; the
 * connection is left as it is.
 */
export async function connectExampleOrcid(): Promise<void> {
  assertSafeFixtureDatabase();
  await disconnectExampleOrcid();
  const sql = postgres(databaseUrl, { connect_timeout: 2, idle_timeout: 1, max: 1 });
  try {
    const rows = await sql<{ id: string }[]>`
      insert into accounts (user_id, provider_id, account_id)
      select u.id, 'orcid', ${EXAMPLE_ORCID_ID}
      from users u
      where u.email = ${seedEmail}
        and not exists (
          select 1 from accounts a where a.user_id = u.id and a.provider_id = 'orcid'
        )
      returning id
    `;
    const id = rows.at(0)?.id;
    if (!id) {
      throw new Error(
        "The ORCID import shot needs a seed account with no ORCID connected. This one has one, " +
          "so the dialog would show that record. Disconnect it under Account → Security first.",
      );
    }
    connectedOrcidAccountId = id;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

/** Removes the account row `connectExampleOrcid` added, and nothing else. */
export async function disconnectExampleOrcid(): Promise<void> {
  if (!connectedOrcidAccountId) return;
  const sql = postgres(databaseUrl, { connect_timeout: 2, idle_timeout: 1, max: 1 });
  try {
    await sql`delete from accounts where id = ${connectedOrcidAccountId}`;
    connectedOrcidAccountId = null;
  } finally {
    await sql.end({ timeout: 1 });
  }
}
