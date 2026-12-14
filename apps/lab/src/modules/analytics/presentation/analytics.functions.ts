import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import type { Environment } from "@repo/analytics/browser/consent";
import { publicAnalyticsKey } from "@repo/analytics/browser/public-key";

import { database } from "../../../db/client.server.ts";
import { recognizedIdentities } from "../../identity/infrastructure/repositories/admission.repository.server.ts";
import { getSession } from "../../identity/presentation/auth.functions.ts";

export const getAnalyticsConfiguration = createServerFn({ method: "GET" }).handler(() => {
  const stage = process.env.LAB_ENVIRONMENT;
  const environment: Environment = stage === "prod" || stage === "dev" ? stage : "local";
  return { environment, posthogKey: environment === "dev" ? "" : publicAnalyticsKey(process.env) };
});

export const getAnalyticsIdentity = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  const session = await getSession();
  if (!session || session.user.banned || session.needsTerms) return null;
  const accounts = await recognizedIdentities(database().db, session.user);
  if (!accounts) return null;
  const linked = accounts.find((account) => account.providerId === "openjii");
  return { id: linked?.accountId ?? "lab:" + session.user.id, email: session.user.email };
});
