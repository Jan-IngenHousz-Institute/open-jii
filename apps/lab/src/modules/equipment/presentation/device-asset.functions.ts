import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server";
import { ensureSession } from "../../identity/presentation/auth.functions";
import { resolveDeviceAsset } from "../application/use-cases/find-unit-by-serial/find-unit-by-serial.server";

export const getDeviceAsset = createServerFn({ method: "GET" })
	.validator(z.object({ identifier: z.string().max(100) }))
	.handler(async ({ data }) => {
		await ensureSession();
		return resolveDeviceAsset(database().db, data.identifier);
	});
