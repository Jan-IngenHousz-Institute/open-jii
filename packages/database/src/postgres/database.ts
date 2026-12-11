import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema.ts";

const getDatabaseUrl = (secrets?: Record<string, unknown>) => {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  const { DB_HOST: host, DB_PORT: port, DB_NAME: name } = process.env;
  const credentials = getCredentials(secrets);

  if (!host || !port || !name || !credentials.user || !credentials.pass) {
    console.warn("Database configuration incomplete");
  }

  const encodedpass = encodeURIComponent(credentials.pass);
  return `postgres://${credentials.user}:${encodedpass}@${host ?? "host"}:${port ?? 5432}/${name ?? "db_name"}?sslmode=require`;
};

const getCredentials = (
  dbCredentials?: Record<string, unknown>,
): {
  user: string;
  pass: string;
} => {
  if (dbCredentials) {
    return {
      user: dbCredentials.username as string,
      pass: dbCredentials.password as string,
    };
  }

  if (!process.env.DB_CREDENTIALS) {
    return { user: "", pass: "" };
  }

  try {
    const credentials = JSON.parse(process.env.DB_CREDENTIALS) as Record<string, string>;

    if (credentials.username && credentials.password) {
      return {
        user: credentials.username,
        pass: credentials.password,
      };
    }

    return { user: "", pass: "" };
  } catch {
    return { user: "", pass: "" };
  }
};

/**
 * Connections the shared handle may hold. With one, every query in a process waits behind
 * every other, so requests that arrive together are answered one after another.
 */
export const SHARED_POOL_SIZE = 10;

export const getClient = (secrets?: Record<string, unknown>, max = 1) =>
  postgres(getDatabaseUrl(secrets), { max });

export const db = drizzle({ client: getClient(undefined, SHARED_POOL_SIZE), schema });

export type DatabaseInstance = typeof db;

/**
 * A second, independent database handle on its own connection, plus its closer.
 *
 * It holds one connection, so everything sent through it runs on one Postgres session,
 * in order. Specs that need to prove a lock drive each side of the race through one of
 * these, so they control which session runs which statement. Always `close()` it.
 */
export const createSecondaryDatabase = (): {
  database: DatabaseInstance;
  close: () => Promise<void>;
} => {
  const client = getClient();
  return {
    database: drizzle({ client, schema }),
    close: async () => {
      await client.end();
    },
  };
};

/** The transaction handle passed to `db.transaction(async (tx) => …)`. */
export type Transaction = Parameters<Parameters<DatabaseInstance["transaction"]>[0]>[0];

/** Root database or transaction handle accepted by shared helpers. */
export type DbOrTx = DatabaseInstance | Transaction;
