import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { database } from "../../../db/client.server";
import { prepareTrialCsv } from "../application/use-cases/prepare-trial-csv/prepare-trial-csv.server";
import { prepareSeedTrialCsvInput } from "../core/models/trial-export";
import { seedHarvestInput } from "../core/rules/harvest-input";
import { requestSeedAuthorization } from "./seeds.functions";

export const prepareSeedTrialCsv = createServerFn({ method: "POST" })
	.validator((raw: unknown) => seedHarvestInput(prepareSeedTrialCsvInput, raw))
	.handler(({ data }) => {
		setResponseHeader("Cache-Control", "no-store");
		return prepareTrialCsv(database().db, requestSeedAuthorization(), data);
	});
