import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server";
import { getObservationSettings } from "../application/use-cases/get-observation-settings/get-observation-settings.server";
import { getSowingObservations } from "../application/use-cases/get-sowing-observations/get-sowing-observations.server";
import { listLotObservations } from "../application/use-cases/list-lot-observations/list-lot-observations.server";
import { listObservationTypes } from "../application/use-cases/list-observation-types/list-observation-types.server";
import { recordObservation } from "../application/use-cases/record-observation/record-observation.server";
import { saveObservationType } from "../application/use-cases/save-observation-type/save-observation-type.server";
import {
	observationInput,
	observationTypeInput,
} from "../core/models/observation";
import { requestSeedAuthorization } from "./seeds.functions";

export const getSeedObservationSettings = createServerFn({
	method: "GET",
}).handler(() =>
	getObservationSettings(database().db, requestSeedAuthorization()),
);
export const getSeedObservationTypes = createServerFn({
	method: "GET",
}).handler(() =>
	listObservationTypes(database().db, requestSeedAuthorization()),
);
export const saveSeedObservationType = createServerFn({ method: "POST" })
	.validator(observationTypeInput)
	.handler(({ data }) =>
		saveObservationType(database().db, requestSeedAuthorization(), data),
	);
export const getSeedLotObservations = createServerFn({ method: "GET" })
	.validator(z.strictObject({ lotId: z.uuid() }))
	.handler(({ data }) =>
		listLotObservations(database().db, requestSeedAuthorization(), data.lotId),
	);
export const recordSeedObservation = createServerFn({ method: "POST" })
	.validator(observationInput)
	.handler(({ data }) =>
		recordObservation(database().db, requestSeedAuthorization(), data),
	);

export const getSeedSowingObservations = createServerFn({ method: "GET" })
	.validator(z.strictObject({ sowingId: z.uuid() }))
	.handler(({ data }) =>
		getSowingObservations(
			database().db,
			requestSeedAuthorization(),
			data.sowingId,
		),
	);
