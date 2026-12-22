import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { expo } from "@better-auth/expo";
import { mcp } from "@better-auth/mcp";
import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth, jwt, lastLoginMethod } from "better-auth/plugins";

import { db, ensurePersonalOrganization } from "@repo/database";

import { getApiKeyForSessionCheck } from "./api-key-session.ts";
import { openJiiEmailOTP } from "./email-otp.ts";
import { sendConfirmEmailOtpEmail } from "./email/confirmEmailOtpEmail.ts";
import { sendOtpEmail } from "./email/otpEmail.ts";
import {
  defaultOAuthScopes,
  mcpResource,
  oauthConsentPage,
  oauthLoginPage,
  oauthScopes,
} from "./mcp.ts";
import { oauthAuthorizationScopes } from "./oauth-authorization-scopes.ts";
import { oauthBearerTokens, openJiiOAuthDiscovery } from "./oauth-bearer-tokens.ts";
import { getOAuthConsents } from "./oauth-consent-list.ts";
import { withOAuthConsentStorage } from "./oauth-consent-storage.ts";
import { AUTH_CLIENT_NETWORK_KEY_HEADER, authSchema, sharedAuthOptions } from "./options.ts";
import { openJiiOrganization } from "./organization/plugin.ts";
import { legacyOAuth2SignIn } from "./providers/legacy-oauth2-sign-in.ts";
import { orcidProvider } from "./providers/orcid.ts";
import { signInEmailRateLimit } from "./sign-in-email-rate-limit.ts";

const environmentPrefix = process.env.ENVIRONMENT_PREFIX ?? "dev";
const clientUrl = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";
const cookieDomain = process.env.COOKIE_DOMAIN;

const provider = mcp({
  resource: mcpResource,
  loginPage: oauthLoginPage,
  consentPage: oauthConsentPage,
  scopes: oauthScopes,
  customAccessTokenClaims: ({ referenceId }) => {
    if (!referenceId) return {};
    const [grantId, version] = referenceId.split(":");
    return { openjii_grant_id: grantId, openjii_grant_version: Number(version) };
  },
  grantTypes: ["authorization_code", "refresh_token"],
  accessTokenExpiresIn: 15 * 60,
  storeTokens: "hashed",
  storeClientSecret: "hashed",
  refreshTokenReuseInterval: 0,
  allowDynamicClientRegistration: false,
  allowUnauthenticatedClientRegistration: false,
  allowPublicClientPrelogin: true,
  allowClientKeyRotation: false,
  clientPrivileges: () => false,
  resourcePrivileges: () => false,
  clientRegistrationDefaultScopes: defaultOAuthScopes,
  // Better Auth stores this entire set for apps identified by a metadata document, so
  // it only bounds what they may ask for. The researcher grants each API permission.
  clientRegistrationAllowedScopes: oauthScopes,
});

// WebAuthn rpID must be a registrable suffix of the WEB origin's hostname
// (ceremonies run on the web app, not on baseURL which is the backend).
// Subdomain deployments share COOKIE_DOMAIN; dev falls back to "localhost".
const passkeyRpId = cookieDomain?.replace(/^\./, "") ?? new URL(clientUrl).hostname;

// Configure custom OAuth providers (ORCID via genericOAuth plugin)
const customOAuthProviders: ReturnType<typeof orcidProvider>[] = [];

if (process.env.AUTH_ORCID_ID && process.env.AUTH_ORCID_SECRET) {
  customOAuthProviders.push(
    orcidProvider({
      clientId: process.env.AUTH_ORCID_ID,
      clientSecret: process.env.AUTH_ORCID_SECRET,
      environment: process.env.AUTH_ORCID_ENVIRONMENT === "sandbox" ? "sandbox" : "production",
      // For a registry that refuses the backend's own callback (the sandbox takes neither
      // http nor localhost), the address registered there; unset everywhere else.
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- an empty value must fall back to the library's own callback, which `??` would not.
      redirectURI: process.env.AUTH_ORCID_REDIRECT_URI || undefined,
    }),
  );
}

export const auth = betterAuth({
  ...sharedAuthOptions,
  logger: {
    level: "info",
    disabled: false,
  },
  database: (options: BetterAuthOptions) =>
    withOAuthConsentStorage(
      (database) => drizzleAdapter(database, { provider: "pg", schema: authSchema })(options),
      db,
      options,
    ),
  secret: process.env.AUTH_SECRET,
  baseURL: apiUrl, // Points to the backend where auth runs
  // The jwt plugin's own session-to-JWT endpoint; the OAuth provider issues tokens instead.
  disabledPaths: ["/token", "/oauth2/update-consent"],
  trustedOrigins: [
    clientUrl,
    "openjii://", // Primary mobile scheme
    "photosynq://", // Secondary mobile scheme
    // Development mode - Expo's exp:// scheme with local IP ranges
    ...(process.env.NODE_ENV === "development"
      ? [
          "exp://", // Trust all Expo URLs (prefix matching)
          "exp://**", // Trust all Expo URLs (wildcard matching)
          "exp://192.168.*.*:*/**", // Trust 192.168.x.x IP range with any port and path
        ]
      : []),
  ],
  rateLimit: {
    window: 60, // 60 seconds
    max: 100, // 100 requests per window
    storage: "database", // Use database storage for production reliability
    customRules: {
      // Stricter limits for OTP/email endpoints to prevent abuse
      "/sign-in/email": {
        window: 60, // 1 minute
        max: 5, // 5 attempts per minute
      },
      "/sign-up/email": {
        window: 60,
        max: 5,
      },
      "/email-otp/send-verification-otp": {
        window: 60,
        max: 3, // Very strict - 3 OTP sends per minute
      },
      "/email-otp/verify-email": {
        window: 60,
        max: 10, // Allow more verification attempts
      },
      "/email-otp/request-email-change": {
        window: 60,
        max: 3,
      },
      "/email-otp/change-email": {
        window: 60,
        max: 10,
      },
      // Less restrictive for session checks
      "/get-session": false, // Disable rate limiting for session checks
    },
  },
  advanced: {
    ipAddress: {
      ipAddressHeaders: [AUTH_CLIENT_NETWORK_KEY_HEADER],
      ipv6Subnet: 128,
    },
    cookiePrefix: `better-auth.${environmentPrefix}`,
    ...(cookieDomain
      ? {
          crossSubDomainCookies: {
            enabled: true,
            domain: cookieDomain,
          },
        }
      : {}),
    database: sharedAuthOptions.advanced.database,
  },
  plugins: [
    signInEmailRateLimit(db),
    {
      id: "client-network-rate-limit",
      onRequest(request) {
        // Better Auth runs the rate limiter before request plugins and endpoint hooks.
        if (!request.headers.has(AUTH_CLIENT_NETWORK_KEY_HEADER)) return Promise.resolve();
        const headers = new Headers(request.headers);
        headers.delete(AUTH_CLIENT_NETWORK_KEY_HEADER);
        return Promise.resolve({ request: new Request(request, { headers }) });
      },
    },
    expo(), // Add Expo plugin for mobile app support
    openJiiEmailOTP({
      playReview: {
        email: process.env.AUTH_PLAY_REVIEW_EMAIL,
        otp: process.env.AUTH_PLAY_REVIEW_OTP,
      },
      async sendEmail({ email, otp, type }) {
        const emailServer = process.env.AUTH_EMAIL_SERVER;
        const emailFrom = process.env.AUTH_EMAIL_FROM;

        if (emailServer && emailFrom) {
          const send = type === "change-email" ? sendConfirmEmailOtpEmail : sendOtpEmail;
          await send({
            to: email,
            otp,
            emailServer,
            emailFrom,
            senderName: "openJII",
            baseUrl: clientUrl,
          });
        }
      },
    }),
    // Organization tier: per-org membership + roles (owner/admin/member).
    // Resources are org-owned; org membership grants baseline access.
    openJiiOrganization(),
    // Add custom OAuth providers using the generic OAuth plugin
    ...(customOAuthProviders.length > 0
      ? [
          genericOAuth({
            config: customOAuthProviders,
          }),
          legacyOAuth2SignIn(),
        ]
      : []),
    // Personal API keys: a valid x-api-key header authenticates REST
    // requests as the owning user (mocked session, no activeOrganizationId).
    apiKey({
      defaultPrefix: "jii_",
      requireName: true,
      keyExpiration: {
        defaultExpiresIn: null,
        minExpiresIn: 1,
        maxExpiresIn: 365,
      },
      // Plugin default is 10 requests/day per key.
      rateLimit: {
        enabled: true,
        timeWindow: 60 * 1000,
        maxRequests: 100,
      },
      customAPIKeyGetter: getApiKeyForSessionCheck,
      enableSessionForAPIKeys: true,
    }),
    passkey({
      rpID: passkeyRpId,
      rpName: "openJII",
      origin: clientUrl,
    }),
    jwt({
      disableSettingJwtHeader: true,
      // OpenID Connect Discovery requires RS256 among the ID token signing algorithms.
      jwks: { keyPairConfig: { alg: "RS256", modulusLength: 2048 } },
    }),
    oauthAuthorizationScopes(),
    oauthBearerTokens(),
    {
      ...provider,
      endpoints: { ...provider.endpoints, getOAuthConsents },
    },
    cimd({
      // Firewalls, ours included, refuse a request without a User-Agent.
      fetchClientMetadataResource: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("User-Agent", "openJII");
        return fetchClientMetadataResource(input, { ...init, headers });
      },
      metadataProfile: "mcp-2026-07-28",
    }),
    lastLoginMethod({
      customResolveMethod: (ctx) => {
        if (ctx.path.startsWith("/callback/")) return ctx.path.split("/callback/")[1];
        if (ctx.path === "/sign-in/email-otp") return "email";
        if (ctx.path === "/passkey/verify-authentication") return "passkey";
        return null;
      },
    }),
  ],
  // Configure built-in social providers
  socialProviders: {
    ...(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET
      ? {
          github: {
            clientId: process.env.AUTH_GITHUB_ID,
            clientSecret: process.env.AUTH_GITHUB_SECRET,
          },
        }
      : {}),
  },
  // Database lifecycle hooks: provision a personal organization for every user
  // on sign-up. Authorization always runs against a resource's owning org, so
  // there is no "active organization" concept on the session — new resources
  // default to the creator's personal org (or an explicit organizationId).
  databaseHooks: {
    session: {
      create: {
        before: () => Promise.resolve({ data: { ipAddress: "" } }),
      },
    },
    user: {
      create: {
        after: async (user) => {
          try {
            await ensurePersonalOrganization(db, { id: user.id, name: user.name });
          } catch (err) {
            console.warn("Failed to provision personal organization for user:", err);
          }
        },
      },
    },
  },
  // Empty, but nestjs-better-auth attaches the backend's @Hook providers to it.
  hooks: {},
});

export type Auth = typeof auth;

// The issuer has a path, so RFC 8414 puts these documents at the origin's root, outside the
// base path Better Auth is mounted on; the backend serves them from there.
const authorizationServerDocument = oauthProviderAuthServerMetadata(auth);
const openIdConfigurationDocument = oauthProviderOpenIdConfigMetadata(auth);
export const oauthAuthorizationServerMetadata = async (request: Request) =>
  openJiiOAuthDiscovery(await authorizationServerDocument(request));
export const oauthOpenIdConfigurationMetadata = async (request: Request) =>
  openJiiOAuthDiscovery(await openIdConfigurationDocument(request));
