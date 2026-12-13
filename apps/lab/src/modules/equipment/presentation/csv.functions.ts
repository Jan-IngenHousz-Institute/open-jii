import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { hostedLabelOrigin } from "../../../common/http/label-origin.ts";
import { database } from "../../../db/client.server.ts";
import { ensureAdmin, ensureSession } from "../../identity/presentation/auth.functions.ts";
import { executeWorkflow } from "../application/services/register-workflow.server.ts";
import { readRegister } from "../application/use-cases/read-register/read-register.server.ts";
import { assetFilters, filterUnits } from "../core/models/workflow.ts";
import { exportCsv, parseImport } from "../infrastructure/adapters/unit-csv.server.ts";
export const downloadCsv = createServerFn({ method: "GET" })
  .validator(assetFilters)
  .handler(async ({ data }) => {
    await ensureSession();
    return exportCsv(filterUnits((await readRegister(database().db)).assets, data));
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
export const labelOrigin = createServerFn({ method: "GET" }).handler(async () => {
  await ensureSession();
  if (process.env.LAB_ENVIRONMENT) return hostedLabelOrigin(process.env);
  return z.url().parse(process.env.BETTER_AUTH_URL);
});
