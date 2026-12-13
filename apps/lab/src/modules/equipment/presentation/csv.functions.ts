import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server";
import {
	ensureAdmin,
	ensureSession,
} from "../../identity/presentation/auth.functions";
import { executeWorkflow } from "../application/services/register-workflow.server";
import { readRegister } from "../application/use-cases/read-register/read-register.server";
import { assetFilters, filterUnits } from "../core/models/workflow";
import {
	exportCsv,
	parseImport,
} from "../infrastructure/adapters/unit-csv.server";
export const downloadCsv = createServerFn({ method: "GET" })
	.validator(assetFilters)
	.handler(async ({ data }) => {
		await ensureSession();
		return exportCsv(
			filterUnits((await readRegister(database().db)).assets, data),
		);
	});
export const importCsv = createServerFn({ method: "POST" })
	.validator(
		z.object({
			text: z.string().max(2000000),
			format: z.enum(["single", "kit", "calibration-rig"]),
		}),
	)
	.handler(async ({ data }) => {
		const session = await ensureAdmin();
		const db = database().db;
		const register = await readRegister(db);
		return executeWorkflow(db, session.user, {
			action: "register",
			assets: parseImport(data.text, data.format, register.locations),
		});
	});
export const labelOrigin = createServerFn({ method: "GET" }).handler(
	async () => {
		await ensureSession();
		return z.url().parse(process.env.BETTER_AUTH_URL);
	},
);
