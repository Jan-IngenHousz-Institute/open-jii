import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server";
import { listMetadataSheetHistory } from "../application/use-cases/list-metadata-sheet-history/list-metadata-sheet-history.server";
import { prepareMetadataSheet } from "../application/use-cases/prepare-metadata-sheet/prepare-metadata-sheet.server";
import { previewMetadataSheet } from "../application/use-cases/preview-metadata-sheet/preview-metadata-sheet.server";
import {
	metadataTrialInput,
	prepareSeedMetadataInput,
	seedMetadataHistoryInput,
} from "../core/models/metadata";
import { metadataInput } from "../core/rules/metadata-input";
import { requestSeedAuthorization } from "./seeds.functions";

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
