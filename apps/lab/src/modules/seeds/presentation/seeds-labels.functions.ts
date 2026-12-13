import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server";
import { listPacketLabels } from "../application/use-cases/list-packet-labels/list-packet-labels.server";
import { resolvePacketLabel } from "../application/use-cases/resolve-packet-label/resolve-packet-label.server";
import { seedLabelCode, seedLabelSource } from "../core/models/label";
import {
	seedLabelCsv,
	seedLabelSheet,
} from "../infrastructure/adapters/label-print.server";
import { requestSeedAuthorization } from "./seeds.functions";

// Selection reads use POST so 250 UUIDs do not exceed proxy URL limits.
export const getSeedLabelPacketIds = createServerFn({ method: "POST" })
	.validator(seedLabelSource)
	.handler(async ({ data }) =>
		(
			await listPacketLabels(database().db, requestSeedAuthorization(), data)
		).map((label) => label.packetId),
	);
export const getSeedLabelPreview = createServerFn({ method: "POST" })
	.validator(seedLabelSource)
	.handler(({ data }) =>
		listPacketLabels(database().db, requestSeedAuthorization(), data),
	);
export const downloadSeedLabelSheet = createServerFn({ method: "POST" })
	.validator(seedLabelSource)
	.handler(async ({ data }) =>
		seedLabelSheet(
			await listPacketLabels(database().db, requestSeedAuthorization(), data),
		),
	);
export const downloadSeedLabelList = createServerFn({ method: "POST" })
	.validator(seedLabelSource)
	.handler(async ({ data }) =>
		seedLabelCsv(
			await listPacketLabels(database().db, requestSeedAuthorization(), data),
		),
	);
export const resolveSeedLabel = createServerFn({ method: "GET" })
	.validator(z.object({ code: seedLabelCode }).strict())
	.handler(({ data }) =>
		resolvePacketLabel(database().db, requestSeedAuthorization(), data.code),
	);
