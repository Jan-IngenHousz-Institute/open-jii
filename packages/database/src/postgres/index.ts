export * from "drizzle-orm";
// `alias` lives in the pg-core entrypoint (not the drizzle-orm root) — re-export it so consumers
// can build table aliases without importing drizzle-orm directly.
export { alias } from "drizzle-orm/pg-core";
export * from "./database.ts";
export * from "./schema.ts";
export * from "./organizations.ts";
export * from "./resource-grants.ts";
export * from "./user-accounts.ts";
