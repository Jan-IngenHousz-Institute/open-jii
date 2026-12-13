import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server";
import { getLotHistory } from "../application/use-cases/get-lot-history/get-lot-history.server";
import { seedHistoryInput } from "../core/models/history";
import { requestSeedAuthorization } from "./seeds.functions";

export const getSeedLotHistory = createServerFn({ method: "GET" })
	.validator(seedHistoryInput)
	.handler(({ data }) =>
		getLotHistory(database().db, requestSeedAuthorization(), data.lotId),
	);
