import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { database } from "../../../db/client.server.ts";
import { ensureSession } from "../../identity/presentation/auth.functions.ts";
import { searchEquipment } from "../application/use-cases/search-equipment/search-equipment.server.ts";
import { searchInput } from "../core/models/equipment-search.ts";

export const getGlobalSearch = createServerFn({ method: "GET" })
  .validator(searchInput)
  .handler(async ({ data }) => {
    await ensureSession();
    setResponseHeader("Cache-Control", "no-store");
    return searchEquipment(database().db, data.query);
  });
