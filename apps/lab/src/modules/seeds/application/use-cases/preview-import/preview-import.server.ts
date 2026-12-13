import type { Database } from "../../../../../db/client.server";
import { previewSeedImportSchema } from "../../../core/models/import";
import { resolveImportRecords } from "../../services/import.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export async function previewImport(
	db: Database,
	authorize: SeedAuthorization,
	input: { text: string },
) {
	const data = previewSeedImportSchema.parse(input);
	return seedRead(authorize, (scope) =>
		db.transaction(
			async (tx) => (await resolveImportRecords(tx, scope, data.text)).preview,
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		),
	);
}
