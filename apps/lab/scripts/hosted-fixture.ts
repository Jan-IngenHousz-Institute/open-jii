// Canonical settings for production-mode probes. All listeners stay on loopback.
export const hostedFixture = {
  LAB_ENVIRONMENT: "prod",
  BETTER_AUTH_URL: "https://lab.openjii.org",
  OPENJII_AUTH_URL: "https://api.openjii.org/api/v1/auth",
  OPENJII_LOGIN_URL: "https://openjii.org/login",
  OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
  OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
};

// Jobs get provider names for admission checks, never the web service's OAuth credentials.
export const hostedJobFixture = {
  ...hostedFixture,
  NODE_ENV: "production",
  AUTH_PROVIDERS: "github,openjii",
};

export function hostedProcessArgs(
  entryPoint = ".output/server/index.mjs",
  guard = "./scripts/loopback-openjii.mjs",
) {
  return ["--import", guard, entryPoint];
}
