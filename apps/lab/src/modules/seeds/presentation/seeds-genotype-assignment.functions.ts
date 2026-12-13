import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { assignCrossGenotype } from "../application/use-cases/assign-cross-genotype/assign-cross-genotype.server.ts";
import { getCrossGenotypeOptions } from "../application/use-cases/get-cross-genotype-options/get-cross-genotype-options.server.ts";
import {
	assignSeedCrossGenotypeInput,
	seedCrossGenotypeLotInput,
} from "../core/models/genotype-assignment.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedCrossGenotypeOptions = createServerFn({ method: "GET" })
	.validator(seedCrossGenotypeLotInput)
	.handler(({ data }) =>
		getCrossGenotypeOptions(
			database().db,
			requestSeedAuthorization(),
			data.lotId,
		),
	);
export const assignSeedCrossGenotype = createServerFn({ method: "POST" })
	.validator(assignSeedCrossGenotypeInput)
	.handler(({ data }) =>
		assignCrossGenotype(database().db, requestSeedAuthorization(), data),
	);
