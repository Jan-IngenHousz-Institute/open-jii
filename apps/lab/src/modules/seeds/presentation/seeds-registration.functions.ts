import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server.ts";
import { getGenotypeDetails } from "../application/use-cases/get-genotype-details/get-genotype-details.server.ts";
import { getLotDetails } from "../application/use-cases/get-lot-details/get-lot-details.server.ts";
import { getRegistrationOverview } from "../application/use-cases/get-registration-overview/get-registration-overview.server.ts";
import { listGenotypes } from "../application/use-cases/list-genotypes/list-genotypes.server.ts";
import { registerGenotype } from "../application/use-cases/register-genotype/register-genotype.server.ts";
import { registerLot } from "../application/use-cases/register-lot/register-lot.server.ts";
import {
	createSeedGenotypeSchema,
	createSeedLotSchema,
} from "../core/models/registration.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

const recordCode = z.object({ code: z.string().min(1).max(200) });
export const getSeedOverview = createServerFn({ method: "GET" }).handler(() =>
	getRegistrationOverview(database().db, requestSeedAuthorization()),
);
export const getSeedGenotype = createServerFn({ method: "GET" })
	.validator(recordCode)
	.handler(({ data }) =>
		getGenotypeDetails(database().db, requestSeedAuthorization(), data.code),
	);
export const getSeedLot = createServerFn({ method: "GET" })
	.validator(recordCode)
	.handler(({ data }) =>
		getLotDetails(database().db, requestSeedAuthorization(), data.code),
	);
export const createSeedGenotype = createServerFn({ method: "POST" })
	.validator(createSeedGenotypeSchema)
	.handler(({ data }) =>
		registerGenotype(database().db, requestSeedAuthorization(), data),
	);
export const createSeedLot = createServerFn({ method: "POST" })
	.validator(createSeedLotSchema)
	.handler(({ data }) =>
		registerLot(database().db, requestSeedAuthorization(), data),
	);

export const getSeedGenotypes = createServerFn({ method: "GET" }).handler(() =>
	listGenotypes(database().db, requestSeedAuthorization()),
);
