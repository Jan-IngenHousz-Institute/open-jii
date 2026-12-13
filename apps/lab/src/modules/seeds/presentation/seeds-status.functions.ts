import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server.ts";
import { getLotStatus } from "../application/use-cases/get-lot-status/get-lot-status.server.ts";
import { getStatusSettings } from "../application/use-cases/get-status-settings/get-status-settings.server.ts";
import { listLotStatuses } from "../application/use-cases/list-lot-statuses/list-lot-statuses.server.ts";
import { setDefaultThresholds } from "../application/use-cases/set-default-thresholds/set-default-thresholds.server.ts";
import { setLotLifecycle } from "../application/use-cases/set-lot-lifecycle/set-lot-lifecycle.server.ts";
import { setLotThreshold } from "../application/use-cases/set-lot-threshold/set-lot-threshold.server.ts";
import {
	seedDefaultThresholdsSchema,
	seedLotLifecycleSchema,
	seedLotThresholdSchema,
	seedStockFilterSchema,
} from "../core/models/status.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedStatusSettings = createServerFn({ method: "GET" }).handler(
	() => getStatusSettings(database().db, requestSeedAuthorization()),
);
export const getSeedLotStatuses = createServerFn({ method: "GET" })
	.validator(
		z.object({ filter: seedStockFilterSchema.default("all") }).strict(),
	)
	.handler(({ data }) =>
		listLotStatuses(database().db, requestSeedAuthorization(), data.filter),
	);
export const getSeedLotStatus = createServerFn({ method: "GET" })
	.validator(z.object({ lotId: z.uuid() }).strict())
	.handler(({ data }) =>
		getLotStatus(database().db, requestSeedAuthorization(), data.lotId),
	);
export const setSeedDefaultThresholds = createServerFn({ method: "POST" })
	.validator(seedDefaultThresholdsSchema)
	.handler(({ data }) =>
		setDefaultThresholds(database().db, requestSeedAuthorization(), data),
	);
export const setSeedLotLifecycle = createServerFn({ method: "POST" })
	.validator(seedLotLifecycleSchema)
	.handler(({ data }) =>
		setLotLifecycle(database().db, requestSeedAuthorization(), data),
	);
export const setSeedLotThreshold = createServerFn({ method: "POST" })
	.validator(seedLotThresholdSchema)
	.handler(({ data }) =>
		setLotThreshold(database().db, requestSeedAuthorization(), data),
	);
