import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { ensureAdmin } from "../../identity/presentation/auth.functions.ts";
import { changeKitAdministration } from "../application/services/kit-administration.server.ts";
import { readKitAdministration } from "../application/use-cases/read-kit-administration/read-kit-administration.server.ts";
import { readKitMappingNotices } from "../application/use-cases/read-kit-mapping-notices/read-kit-mapping-notices.server.ts";
import { kitAdministrationInput } from "../core/models/kit-administration.ts";

export const getKitMappingNotices = createServerFn({ method: "GET" }).handler(
	async () => {
		await ensureAdmin();
		return readKitMappingNotices(database().db);
	},
);

export const getKitAdministration = createServerFn({ method: "GET" }).handler(
	async () => {
		const session = await ensureAdmin();
		return readKitAdministration(database().db, session.user);
	},
);
export const updateKitAdministration = createServerFn({ method: "POST" })
	.validator(kitAdministrationInput)
	.handler(async ({ data }) => {
		const session = await ensureAdmin();
		return changeKitAdministration(database().db, session.user, data);
	});
