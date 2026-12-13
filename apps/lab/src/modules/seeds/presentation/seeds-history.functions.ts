import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { getLotHistory } from "../application/use-cases/get-lot-history/get-lot-history.server.ts";
import { seedHistoryInput } from "../core/models/history.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedLotHistory = createServerFn({ method: "GET" })
	.validator(seedHistoryInput)
	.handler(({ data }) =>
		getLotHistory(database().db, requestSeedAuthorization(), data.lotId),
	);
