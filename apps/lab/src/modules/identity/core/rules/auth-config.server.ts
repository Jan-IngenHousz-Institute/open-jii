import { z } from "zod";

import { JII_ORGANIZATION_ID, JII_TESTING_ORGANIZATION_ID } from "../models/jii-organization.ts";

const organizationId = z.uuid();
const hostedSettings = {
  dev: {
    BETTER_AUTH_URL: "https://lab.dev.openjii.org",
    OPENJII_AUTH_URL: "https://api.dev.openjii.org/api/v1/auth",
    OPENJII_LOGIN_URL: "https://dev.openjii.org/login",
    OPENJII_SESSION_COOKIE: "__Secure-better-auth.dev.session_token",
    OPENJII_ADMIN_ORG_ID: JII_TESTING_ORGANIZATION_ID,
  },
  prod: {
    BETTER_AUTH_URL: "https://lab.openjii.org",
    OPENJII_AUTH_URL: "https://api.openjii.org/api/v1/auth",
    OPENJII_LOGIN_URL: "https://openjii.org/login",
    OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
    OPENJII_ADMIN_ORG_ID: JII_ORGANIZATION_ID,
  },
};

function loopbackOrigin(value: string) {
  const url = new URL(value);
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

export function validateHostedSettings(env: Record<string, string | undefined>) {
  const stage = env.LAB_ENVIRONMENT;
  if (env.NODE_ENV !== "production") {
    if (stage) throw new Error("LAB_ENVIRONMENT requires NODE_ENV=production");
    if (
      !env.BETTER_AUTH_URL &&
      [env.OPENJII_AUTH_URL, env.OPENJII_LOGIN_URL].some((url) => url && !loopbackOrigin(url))
    )
      throw new Error("Non-local openJII endpoints require BETTER_AUTH_URL");
    if (env.BETTER_AUTH_URL && !loopbackOrigin(env.BETTER_AUTH_URL))
      throw new Error("Non-local BETTER_AUTH_URL requires LAB_ENVIRONMENT and NODE_ENV=production");
    return;
  }
  if (stage !== "dev" && stage !== "prod") throw new Error("LAB_ENVIRONMENT must be dev or prod");
  for (const [name, expected] of Object.entries(hostedSettings[stage]))
    if (env[name] !== expected) throw new Error(`${name} does not match LAB_ENVIRONMENT`);
}

export type LoginProvider = "github" | "openjii";
export function githubIds(value = "") {
  const ids = value
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.some((id) => !/^[1-9][0-9]*$/.test(id)))
    throw new Error("GitHub identity lists require immutable numeric IDs");
  return new Set(ids);
}
function selectedProviders(env: Record<string, string | undefined>): LoginProvider[] {
  if (env.NODE_ENV === "production" && !env.AUTH_PROVIDERS?.trim())
    throw new Error("Production requires at least one explicit provider in AUTH_PROVIDERS");
  const selected = env.AUTH_PROVIDERS?.trim()
    ? env.AUTH_PROVIDERS.split(",").map((value) => value.trim())
    : [
        ...(env.AUTH_GITHUB_CLIENT_ID && env.AUTH_GITHUB_CLIENT_SECRET ? ["github"] : []),
        ...(env.OPENJII_AUTH_URL && env.OPENJII_SESSION_COOKIE && env.OPENJII_LOGIN_URL
          ? ["openjii"]
          : []),
      ];
  const providers: LoginProvider[] = [];
  for (const provider of new Set(selected)) {
    if (provider !== "github" && provider !== "openjii")
      throw new Error("AUTH_PROVIDERS supports only github and openjii");
    providers.push(provider);
  }
  if (env.LAB_ENVIRONMENT === "dev" && providers.includes("github"))
    throw new Error("Hosted dev allows only openJII sign-in");
  return providers;
}

// Delivery checks account eligibility without signing users in.
export function providersForDelivery(env: Record<string, string | undefined>) {
  validateHostedSettings(env);
  return selectedProviders(env);
}

export function configuredAuthProviders(env: Record<string, string | undefined>) {
  const providers = selectedProviders(env);
  for (const provider of providers) {
    const required =
      provider === "github"
        ? ["AUTH_GITHUB_CLIENT_ID", "AUTH_GITHUB_CLIENT_SECRET"]
        : ["OPENJII_AUTH_URL", "OPENJII_SESSION_COOKIE", "OPENJII_LOGIN_URL"];
    for (const name of required)
      if (!env[name]?.trim()) throw new Error(`Selected ${provider} requires ${name}`);
    if (provider === "github") {
      githubIds(env.AUTH_GITHUB_ALLOWED_IDS);
      githubIds(env.AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS);
    } else {
      openjiiConfig(env);
    }
  }
  if (!providers.includes("openjii")) validateHostedSettings(env);
  return providers;
}

export interface OpenjiiConfig {
  authUrl: string;
  cookieName: string;
  loginUrl: string;
  adminOrgId: string;
}
export function openjiiConfig(env: Record<string, string | undefined>): OpenjiiConfig {
  const auth = new URL(env.OPENJII_AUTH_URL ?? "");
  const login = new URL(env.OPENJII_LOGIN_URL ?? "");
  for (const url of [auth, login]) {
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" &&
        !(env.NODE_ENV !== "production" && local && url.protocol === "http:"))
    )
      throw new Error("openJII endpoints require HTTPS, or local HTTP in development");
  }
  const cookieName = env.OPENJII_SESSION_COOKIE ?? "";
  if (!/^(?:__Secure-)?better-auth\.[a-z0-9-]+\.session_token$/.test(cookieName))
    throw new Error("Invalid openJII session cookie name");
  const adminOrgId = env.OPENJII_ADMIN_ORG_ID;
  if (!adminOrgId || !organizationId.safeParse(adminOrgId).success)
    throw new Error("OPENJII_ADMIN_ORG_ID must be a UUID");
  validateHostedSettings(env);
  return {
    authUrl: auth.href.replace(/\/$/, ""),
    cookieName,
    adminOrgId,
    loginUrl: login.href,
  };
}
