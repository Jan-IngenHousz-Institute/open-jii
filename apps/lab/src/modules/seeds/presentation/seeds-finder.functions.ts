import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server";
import { exportLots } from "../application/use-cases/export-lots/export-lots.server";
import { findLots } from "../application/use-cases/find-lots/find-lots.server";
import { seedFinderInput } from "../core/models/finder";
import { requestSeedAuthorization } from "./seeds.functions";

export const getSeedLots = createServerFn({ method: "GET" })
	.validator(seedFinderInput)
	.handler(({ data }) =>
		findLots(database().db, requestSeedAuthorization(), data),
	);
export const exportSeedLots = createServerFn({ method: "GET" })
	.validator(seedFinderInput)
	.handler(({ data }) =>
		exportLots(database().db, requestSeedAuthorization(), data),
	);
