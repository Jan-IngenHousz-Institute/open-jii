import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { exportLots } from "../application/use-cases/export-lots/export-lots.server.ts";
import { findLots } from "../application/use-cases/find-lots/find-lots.server.ts";
import { seedFinderInput } from "../core/models/finder.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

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
