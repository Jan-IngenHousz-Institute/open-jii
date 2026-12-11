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

export const getClient = (secrets?: Record<string, unknown>, max = 1) =>
  postgres(getDatabaseUrl(secrets), { max });

const poolSize = Number(process.env.DB_POOL_SIZE ?? 1);
if (!Number.isSafeInteger(poolSize) || poolSize < 1) {
  throw new Error("DB_POOL_SIZE must be a positive integer");
}

export const db = drizzle({ client: getClient(undefined, poolSize), schema });

export type DatabaseInstance = typeof db;

/**
 * A second, independent database handle on its own connection, plus its closer.
 *
 * The shared {@link db} defaults to one connection, so two "concurrent"
 * operations through it are serialized by the driver and never contend in Postgres
 * — which makes row locking untestable: `SELECT … FOR UPDATE` can never block, so a
 * race spec would pass even with the lock absent. Specs that need to prove a lock
 * drive one side of the race through one of these. Always `close()` it.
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
