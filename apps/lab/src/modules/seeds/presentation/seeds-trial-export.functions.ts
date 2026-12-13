import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { database } from "../../../db/client.server.ts";
import { prepareTrialCsv } from "../application/use-cases/prepare-trial-csv/prepare-trial-csv.server.ts";
import { prepareSeedTrialCsvInput } from "../core/models/trial-export.ts";
import { seedHarvestInput } from "../core/rules/harvest-input.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const prepareSeedTrialCsv = createServerFn({ method: "POST" })
  .validator((raw: unknown) => seedHarvestInput(prepareSeedTrialCsvInput, raw))
  .handler(({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    return prepareTrialCsv(database().db, requestSeedAuthorization(), data);
  });
