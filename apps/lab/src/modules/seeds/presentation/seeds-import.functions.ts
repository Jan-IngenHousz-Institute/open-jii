import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server";
import { commitImport } from "../application/use-cases/commit-import/commit-import.server";
import { previewImport } from "../application/use-cases/preview-import/preview-import.server";
import {
	commitSeedImportSchema,
	previewSeedImportSchema,
} from "../core/models/import";
import { requestSeedAuthorization } from "./seeds.functions";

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
