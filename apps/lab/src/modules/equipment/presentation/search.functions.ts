import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { database } from "../../../db/client.server";
import { ensureSession } from "../../identity/presentation/auth.functions";
import { searchEquipment } from "../application/use-cases/search-equipment/search-equipment.server";
import { searchInput } from "../core/models/equipment-search";

export const getGlobalSearch = createServerFn({ method: "GET" })
	.validator(searchInput)
	.handler(async ({ data }) => {
		await ensureSession();
		setResponseHeader("Cache-Control", "no-store");
		return searchEquipment(database().db, data.query);
	});
