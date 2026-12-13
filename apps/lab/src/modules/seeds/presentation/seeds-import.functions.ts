import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { commitImport } from "../application/use-cases/commit-import/commit-import.server.ts";
import { previewImport } from "../application/use-cases/preview-import/preview-import.server.ts";
import {
	commitSeedImportSchema,
	previewSeedImportSchema,
} from "../core/models/import.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const previewSeedImport = createServerFn({ method: "POST" })
	.validator(previewSeedImportSchema)
	.handler(({ data }) =>
		previewImport(database().db, requestSeedAuthorization(), data),
	);
export const commitSeedImport = createServerFn({ method: "POST" })
	.validator(commitSeedImportSchema)
	.handler(({ data }) =>
		commitImport(database().db, requestSeedAuthorization(), data),
	);
