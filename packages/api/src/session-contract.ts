import { z } from "zod";

export const authBasePath = "/api/v1/auth";
export const sessionQuery = "/get-session?disableCookieCache=true&disableRefresh=true";
export const nonMemberCode = "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION";

export function memberRolePath(organizationId: string) {
  return `/organization/get-active-member-role?organizationId=${encodeURIComponent(organizationId)}`;
}

export function authCookiePrefix(environment: string) {
  return `better-auth.${environment}`;
}

export const sessionCookiePattern = /^(?:__Secure-)?better-auth\.[a-z0-9-]+\.session_token$/;

export function hostedSession(environment: "dev" | "prod") {
  const domain = environment === "dev" ? "dev.openjii.org" : "openjii.org";
  return {
    authUrl: `https://api.${domain}${authBasePath}`,
    loginUrl: `https://${domain}/login`,
    cookieName: `__Secure-${authCookiePrefix(environment)}.session_token`,
  };
}

// Strip token and any other fields sibling applications do not need.
export const sessionSchema = z.object({
  session: z.object({
    userId: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
  user: z.object({
    id: z.string().min(1).max(256),
    name: z.string().max(2000),
    email: z.email(),
    emailVerified: z.boolean(),
    image: z.string().nullable().optional(),
    registered: z.boolean(),
  }),
});
