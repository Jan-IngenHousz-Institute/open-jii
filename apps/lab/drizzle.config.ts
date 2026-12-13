import { defineConfig } from "drizzle-kit";

import { localDatabaseUrl } from "./local-database.ts";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? localDatabaseUrl,
  },
});
