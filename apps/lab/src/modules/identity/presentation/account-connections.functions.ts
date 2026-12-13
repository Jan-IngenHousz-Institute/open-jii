import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { database } from "../../../db/client.server.ts";
import { seedGate } from "../../seeds/core/rules/seeds-release-setting.server.ts";
import {
	configuredAuthProviders,
	openjiiConfig,
} from "../core/rules/auth-config.server.ts";
import { recognizedIdentities } from "../infrastructure/repositories/admission.repository.server.ts";
import { requireTerms } from "../infrastructure/repositories/terms.repository.server.ts";
import { getSession } from "./auth.functions.ts";

export const getAccountConnections = createServerFn({ method: "GET" }).handler(
	async () => {
		setResponseHeader("Cache-Control", "no-store");
		const current = await getSession();
		if (!current) throw new Error("Unauthorized");
		await requireTerms(database().db, current.user.id);
		if (
			current.user.banned ||
			(current.user.accessStatus !== "approved" &&
				seedGate(process.env).mode !== "organization")
		)
			return {
				available: false,
				github: false,
				openjii: false,
				enabled: false,
				loginUrl: null,
				seedOrganizationMode: false,
			};
		const accounts = await recognizedIdentities(database().db, current.user);
		const enabled = configuredAuthProviders(process.env).includes("openjii");
		const loginUrl = enabled
			? new URL(openjiiConfig(process.env).loginUrl)
			: null;
		loginUrl?.searchParams.set(
			"callbackUrl",
			new URL("/account", process.env.BETTER_AUTH_URL).href,
		);
		return {
			available: true,
			seedOrganizationMode:
				enabled && seedGate(process.env).mode === "organization",
			github: !!accounts?.some((account) => account.providerId === "github"),
			openjii: !!accounts?.some((account) => account.providerId === "openjii"),
			enabled,
			loginUrl: loginUrl?.href ?? null,
		};
	},
);
