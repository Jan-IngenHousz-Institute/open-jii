import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { getLotGenealogy } from "../application/use-cases/get-lot-genealogy/get-lot-genealogy.server.ts";
import { listParentLots } from "../application/use-cases/list-parent-lots/list-parent-lots.server.ts";
import { listTrialHarvests } from "../application/use-cases/list-trial-harvests/list-trial-harvests.server.ts";
import { recordCross } from "../application/use-cases/record-cross/record-cross.server.ts";
import { recordHarvest } from "../application/use-cases/record-harvest/record-harvest.server.ts";
import {
	recordSeedCrossInput,
	recordSeedHarvestInput,
	seedGenealogyInput,
	seedHarvestTrialInput,
} from "../core/models/harvest.ts";
import { seedHarvestInput } from "../core/rules/harvest-input.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const recordSeedHarvest = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		seedHarvestInput(recordSeedHarvestInput, value),
	)
	.handler(({ data }) =>
		recordHarvest(database().db, requestSeedAuthorization(), data),
	);
export const recordSeedCross = createServerFn({ method: "POST" })
	.validator((value: unknown) => seedHarvestInput(recordSeedCrossInput, value))
	.handler(({ data }) =>
		recordCross(database().db, requestSeedAuthorization(), data),
	);
export const getSeedLotGenealogy = createServerFn({ method: "GET" })
	.validator((value: unknown) => seedHarvestInput(seedGenealogyInput, value))
	.handler(({ data }) =>
		getLotGenealogy(database().db, requestSeedAuthorization(), data.lotId),
	);
export const getSeedTrialHarvests = createServerFn({ method: "GET" })
	.validator((value: unknown) => seedHarvestInput(seedHarvestTrialInput, value))
	.handler(({ data }) =>
		listTrialHarvests(database().db, requestSeedAuthorization(), data.trialId),
	);
export const getSeedParentLots = createServerFn({ method: "GET" }).handler(() =>
	listParentLots(database().db, requestSeedAuthorization()),
);
