import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server.ts";
import { cancelSowing } from "../application/use-cases/cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../application/use-cases/confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../application/use-cases/create-trial/create-trial.server.ts";
import { getTrialDetails } from "../application/use-cases/get-trial-details/get-trial-details.server.ts";
import { listLotTrials } from "../application/use-cases/list-lot-trials/list-lot-trials.server.ts";
import { listSowingPackets } from "../application/use-cases/list-sowing-packets/list-sowing-packets.server.ts";
import { listTrials } from "../application/use-cases/list-trials/list-trials.server.ts";
import { removeSowingDraft } from "../application/use-cases/remove-sowing-draft/remove-sowing-draft.server.ts";
import { saveSowingDraft } from "../application/use-cases/save-sowing-draft/save-sowing-draft.server.ts";
import { updateTrial } from "../application/use-cases/update-trial/update-trial.server.ts";
import {
	cancelSeedSowingInput,
	confirmSeedSowingsInput,
	createSeedTrialInput,
	removeSeedDraftInput,
	saveSeedDraftInput,
	seedLotTrialsInput,
	seedTrialIdInput,
	updateSeedTrialInput,
} from "../core/models/trials.ts";
import { seedTrialInput } from "../core/rules/trial-input.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedTrials = createServerFn({ method: "GET" }).handler(() =>
	listTrials(database().db, requestSeedAuthorization()),
);
export const getSeedSowingPackets = createServerFn({ method: "GET" }).handler(
	() => listSowingPackets(database().db, requestSeedAuthorization()),
);
export const getSeedTrial = createServerFn({ method: "GET" })
	.validator((v: unknown) => seedTrialInput(seedTrialIdInput, v))
	.handler(({ data }) =>
		getTrialDetails(database().db, requestSeedAuthorization(), data.trialId),
	);
export const getSeedLotTrials = createServerFn({ method: "GET" })
	.validator((v: unknown) => seedTrialInput(seedLotTrialsInput, v))
	.handler(({ data }) =>
		listLotTrials(database().db, requestSeedAuthorization(), data.lotId),
	);
export const createSeedTrial = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(createSeedTrialInput, v))
	.handler(({ data }) =>
		createTrial(database().db, requestSeedAuthorization(), data),
	);
export const updateSeedTrial = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(updateSeedTrialInput, v))
	.handler(({ data }) =>
		updateTrial(database().db, requestSeedAuthorization(), data),
	);
export const saveSeedSowingDraft = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(saveSeedDraftInput, v))
	.handler(({ data }) =>
		saveSowingDraft(database().db, requestSeedAuthorization(), data),
	);
export const removeSeedSowingDraft = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(removeSeedDraftInput, v))
	.handler(({ data }) =>
		removeSowingDraft(database().db, requestSeedAuthorization(), data),
	);
export const confirmSeedSowings = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(confirmSeedSowingsInput, v))
	.handler(({ data }) =>
		confirmSowings(database().db, requestSeedAuthorization(), data),
	);
export const cancelSeedSowing = createServerFn({ method: "POST" })
	.validator((v: unknown) => seedTrialInput(cancelSeedSowingInput, v))
	.handler(({ data }) =>
		cancelSowing(database().db, requestSeedAuthorization(), data),
	);
