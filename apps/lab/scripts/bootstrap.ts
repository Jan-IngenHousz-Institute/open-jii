import { database } from "../src/db/client.server.ts";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../src/modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { bootstrapAccess } from "../src/modules/identity/application/use-cases/bootstrap-access/bootstrap-access.server.ts";
import { configuredAuthProviders } from "../src/modules/identity/core/rules/auth-config.server.ts";

// Static imports resolve first, so the image smoke check covers the whole bundle.
if (process.argv[2] === "--check") {
  console.info("Bootstrap imports resolved");
  process.exit(0);
}

configuredAuthProviders(process.env);
const { db, client } = database();
try {
  await bootstrapTypes(db);
  await bootstrapKitRules(db);
  await bootstrapAccess(db, process.env);
  console.info("Reference asset types and eligible account access bootstrapped");
} finally {
  await client.end();
}
