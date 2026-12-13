import { database } from "../src/db/client.server";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server";
import { bootstrapKitRules } from "../src/modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server";
import { bootstrapAccess } from "../src/modules/identity/application/use-cases/bootstrap-access/bootstrap-access.server";

// Static imports resolve first, so the image smoke check covers the whole bundle.
if (process.argv[2] === "--check") {
	console.info("Bootstrap imports resolved");
	process.exit(0);
}

const { db, client } = database();
try {
	await bootstrapTypes(db);
	await bootstrapKitRules(db);
	await bootstrapAccess(db, process.env);
	console.info(
		"Reference asset types and eligible account access bootstrapped",
	);
} finally {
	await client.end();
}
