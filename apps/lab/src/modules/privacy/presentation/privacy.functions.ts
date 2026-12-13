import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { database } from "../../../db/client.server.ts";
import { acceptTerms } from "../../identity/application/services/terms.server.ts";
import {
	ensureAdmin,
	getSession,
} from "../../identity/presentation/auth.functions.ts";
import { decidePrivacyRequest } from "../application/use-cases/decide-privacy-request/decide-privacy-request.server.ts";
import { accountPrivacy } from "../application/use-cases/read-account-privacy/read-account-privacy.server.ts";
import { privacyQueue } from "../application/use-cases/read-privacy-queue/read-privacy-queue.server.ts";
import { submitPrivacyRequest } from "../application/use-cases/submit-privacy-request/submit-privacy-request.server.ts";
import {
	privacyDecisionInput,
	privacyRequestInput,
} from "../core/models/privacy-request.ts";
import { exportPersonalData } from "../infrastructure/repositories/personal-data.repository.server.ts";

// These rights endpoints deliberately require identity without membership or
// terms acceptance. Never accept a userId supplied by the browser.
async function ownIdentity() {
	const session = await getSession();
	if (!session) throw new Error("Unauthorized");
	return session.user.id;
}
export const getAccountPrivacy = createServerFn({ method: "GET" }).handler(
	async () => accountPrivacy(database().db, await ownIdentity()),
);
export const downloadPersonalData = createServerFn({ method: "POST" }).handler(
	async () => exportPersonalData(database().db, await ownIdentity()),
);
export const requestPrivacy = createServerFn({ method: "POST" })
	.validator(privacyRequestInput)
	.handler(async ({ data }) =>
		submitPrivacyRequest(database().db, await ownIdentity(), data),
	);
export const acceptCurrentTerms = createServerFn({ method: "POST" })
	.validator(z.object({ version: z.string().min(1).max(100) }))
	.handler(async ({ data }) =>
		acceptTerms(database().db, await ownIdentity(), data.version),
	);
export const getPrivacyQueue = createServerFn({ method: "GET" }).handler(
	async () => {
		await ensureAdmin();
		return privacyQueue(database().db);
	},
);
export const reviewPrivacy = createServerFn({ method: "POST" })
	.validator(privacyDecisionInput)
	.handler(async ({ data }) => {
		const session = await ensureAdmin();
		return decidePrivacyRequest(database().db, session.user, data);
	});
