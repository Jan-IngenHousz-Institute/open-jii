import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { confirmSowingList } from "../application/use-cases/confirm-sowing-list/confirm-sowing-list.server.ts";
import { previewSowingList } from "../application/use-cases/preview-sowing-list/preview-sowing-list.server.ts";
import { parseSowingListInput } from "../core/rules/sowing-list-input.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const previewSeedSowingList = createServerFn({ method: "POST" })
	.validator(parseSowingListInput)
	.handler(({ data }) =>
		previewSowingList(database().db, requestSeedAuthorization(), data),
	);
export const confirmSeedSowingList = createServerFn({ method: "POST" })
	.validator(parseSowingListInput)
	.handler(({ data }) =>
		confirmSowingList(database().db, requestSeedAuthorization(), data),
	);
