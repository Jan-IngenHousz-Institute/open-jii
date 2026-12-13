import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { listMetadataSheetHistory } from "../application/use-cases/list-metadata-sheet-history/list-metadata-sheet-history.server.ts";
import { prepareMetadataSheet } from "../application/use-cases/prepare-metadata-sheet/prepare-metadata-sheet.server.ts";
import { previewMetadataSheet } from "../application/use-cases/preview-metadata-sheet/preview-metadata-sheet.server.ts";
import {
	metadataTrialInput,
	prepareSeedMetadataInput,
	seedMetadataHistoryInput,
} from "../core/models/metadata.ts";
import { metadataInput } from "../core/rules/metadata-input.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedMetadataPreview = createServerFn({ method: "GET" })
	.validator((raw: unknown) => metadataInput(metadataTrialInput, raw))
	.handler(({ data }) =>
		previewMetadataSheet(database().db, requestSeedAuthorization(), data),
	);
export const prepareSeedMetadata = createServerFn({ method: "POST" })
	.validator((raw: unknown) => metadataInput(prepareSeedMetadataInput, raw))
	.handler(({ data }) =>
		prepareMetadataSheet(database().db, requestSeedAuthorization(), data),
	);
export const getSeedMetadataHistory = createServerFn({ method: "GET" })
	.validator((raw: unknown) => metadataInput(seedMetadataHistoryInput, raw))
	.handler(({ data }) =>
		listMetadataSheetHistory(database().db, requestSeedAuthorization(), data),
	);
