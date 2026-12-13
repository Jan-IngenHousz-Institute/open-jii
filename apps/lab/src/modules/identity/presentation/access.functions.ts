import { createServerFn } from "@tanstack/react-start";

import { database } from "../../../db/client.server.ts";
import { decideAccess } from "../application/use-cases/decide-access/decide-access.server.ts";
import { ownAccessRequest } from "../application/use-cases/get-own-access-request/get-own-access-request.server.ts";
import { submitAccessRequest } from "../application/use-cases/submit-access-request/submit-access-request.server.ts";
import { accessDecisionInput, accessRequestInput } from "../core/models/access-request.ts";
import { requireTerms } from "../infrastructure/repositories/terms.repository.server.ts";
import { ensureAdmin, getSession } from "./auth.functions.ts";

// Pending identities may only read and submit their own access request.
export const getOwnAccessRequest = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");
  return ownAccessRequest(database().db, session.user.id);
});
export const requestAccess = createServerFn({ method: "POST" })
  .validator(accessRequestInput)
  .handler(async ({ data }) => {
    const session = await getSession();
    if (!session) throw new Error("Unauthorized");
    await requireTerms(database().db, session.user.id);
    return submitAccessRequest(database().db, session.user.id, data);
  });
export const reviewAccess = createServerFn({ method: "POST" })
  .validator(accessDecisionInput)
  .handler(async ({ data }) => {
    const session = await ensureAdmin();
    return decideAccess(database().db, session.user.id, data);
  });
