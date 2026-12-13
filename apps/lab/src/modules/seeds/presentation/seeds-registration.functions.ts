import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server";
import { getGenotypeDetails } from "../application/use-cases/get-genotype-details/get-genotype-details.server";
import { getLotDetails } from "../application/use-cases/get-lot-details/get-lot-details.server";
import { getRegistrationOverview } from "../application/use-cases/get-registration-overview/get-registration-overview.server";
import { listGenotypes } from "../application/use-cases/list-genotypes/list-genotypes.server";
import { registerGenotype } from "../application/use-cases/register-genotype/register-genotype.server";
import { registerLot } from "../application/use-cases/register-lot/register-lot.server";
import {
	createSeedGenotypeSchema,
	createSeedLotSchema,
} from "../core/models/registration";
import { requestSeedAuthorization } from "./seeds.functions";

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
