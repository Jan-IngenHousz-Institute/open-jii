import { z } from "zod";

import {
  memberRolePath,
  nonMemberCode,
  sessionQuery,
  sessionSchema,
} from "@repo/api/session-contract";

import type { OpenjiiOrganizationRole } from "../../core/models/openjii-organization-role.ts";
import type { OpenjiiConfig } from "../../core/rules/auth-config.server.ts";
import { logOpenjiiFailure } from "../better-auth/auth-logging.server.ts";

const nonMember = z.object({ code: z.literal(nonMemberCode) });
type OpenjiiUser = z.infer<typeof sessionSchema>["user"];

export type SessionCheck =
  | { status: "valid"; user: OpenjiiUser }
  | { status: "invalid" }
  | { status: "unavailable" };

// Do not decode or normalize the value. It includes openJII's signature.
function tokenCookie(config: OpenjiiConfig, headers: Headers) {
  const matches = (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${config.cookieName}=`));
  return matches.length === 1 && matches[0].length > config.cookieName.length + 1
    ? matches[0]
    : null;
}
async function request(config: OpenjiiConfig, headers: Headers, path: string) {
  const cookie = tokenCookie(config, headers);
  if (!cookie) return null;
  return fetch(`${config.authUrl}${path}`, {
    method: "GET",
    headers: { Cookie: cookie },
    redirect: "error",
    signal: AbortSignal.timeout(2000),
    cache: "no-store",
  });
}
export async function checkOpenjiiSession(
  config: OpenjiiConfig,
  headers: Headers,
): Promise<SessionCheck> {
  try {
    const response = await request(config, headers, sessionQuery);
    if (!response) return { status: "invalid" };
    if (response.status !== 200) throw new Error();
    const body: unknown = await response.json();
    if (body === null) return { status: "invalid" };
    const parsed = sessionSchema.safeParse(body);
    if (!parsed.success) throw new Error();
    const { user, session } = parsed.data;
    if (session.userId !== user.id) throw new Error();
    if (Date.parse(session.expiresAt) <= Date.now()) return { status: "invalid" };
    return { status: "valid", user };
  } catch {
    logOpenjiiFailure();
    return { status: "unavailable" };
  }
}
export async function checkOpenjiiMembership(
  config: OpenjiiConfig,
  headers: Headers,
  organizationId: string,
): Promise<"member" | "nonmember" | "unavailable"> {
  if (!organizationId) return "nonmember";
  try {
    const response = await request(config, headers, memberRolePath(organizationId));
    if (!response) throw new Error();
    const body: unknown = await response.json();
    if (response.status === 403 && nonMember.safeParse(body).success) return "nonmember";
    if (response.status !== 200 || !z.object({ role: z.string().min(1) }).safeParse(body).success)
      throw new Error();
    return "member";
  } catch {
    logOpenjiiFailure();
    return "unavailable";
  }
}

// Seeds recognizes only the documented roles. Creation-only Equipment admission
// above retains its existing contract and is never used as live Seed authority.
export async function checkOpenjiiOrganizationRole(
  config: OpenjiiConfig,
  headers: Headers,
  organizationId: string,
): Promise<
  { status: "member"; role: OpenjiiOrganizationRole } | { status: "nonmember" | "unavailable" }
> {
  try {
    const response = await request(config, headers, memberRolePath(organizationId));
    if (!response) return { status: "nonmember" };
    const body: unknown = await response.json();
    if (response.status === 403 && nonMember.safeParse(body).success)
      return { status: "nonmember" };
    const parsed = z.object({ role: z.enum(["member", "admin", "owner"]) }).safeParse(body);
    if (response.status !== 200 || !parsed.success) throw new Error();
    return { status: "member", role: parsed.data.role };
  } catch {
    logOpenjiiFailure();
    return { status: "unavailable" };
  }
}
