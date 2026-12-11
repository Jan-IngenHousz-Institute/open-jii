import type { DBAdapter } from "better-auth";
import { z } from "zod";

import { and, gt, like, sql, verifications } from "@repo/database";

export const authorizationCodeIdentifier = "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$";

export const authorizationCodeOwner = z.object({
  type: z.literal("authorization_code"),
  userId: z.string(),
  query: z.object({ client_id: z.string() }),
});

export function readCodeOwner(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return authorizationCodeOwner.safeParse(parsed).data;
  } catch {
    return undefined;
  }
}

function jsonFieldPattern(field: string, value: string) {
  const fragment = `${JSON.stringify(field)}:${JSON.stringify(value)}`;
  return `%${fragment.replace(/[\\%_]/g, "\\$&")}%`;
}

export function approvalTargetId(
  input: Pick<Parameters<DBAdapter["delete"]>[0], "model" | "where">,
) {
  const [filter] = input.where;
  if (
    input.model !== "oauthConsent" ||
    input.where.length !== 1 ||
    filter.field !== "id" ||
    typeof filter.value !== "string" ||
    (filter.operator !== undefined && filter.operator !== "eq")
  ) {
    return undefined;
  }
  return filter.value;
}

export function authorizationCodeCandidates(
  userId: string,
  clientId: string | undefined,
  now: Date,
) {
  return and(
    gt(verifications.expiresAt, now),
    sql`${verifications.identifier} ~ ${authorizationCodeIdentifier}`,
    like(verifications.value, jsonFieldPattern("userId", userId)),
    clientId === undefined
      ? undefined
      : like(verifications.value, jsonFieldPattern("client_id", clientId)),
  );
}

export function isAuthorizationCodeOf(value: string, userId: string, clientId: string | undefined) {
  const code = readCodeOwner(value);
  return code?.userId === userId && (clientId === undefined || code.query.client_id === clientId);
}
