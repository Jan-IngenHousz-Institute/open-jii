import { expect, it } from "vitest";

import {
  configuredAuthProviders,
  openjiiConfig,
  providersForDelivery,
  validateHostedSettings,
} from "./auth-config.server.ts";

const github = {
  AUTH_GITHUB_CLIENT_ID: "fixture-client-id",
  AUTH_GITHUB_CLIENT_SECRET: "fixture-secret",
  AUTH_GITHUB_ALLOWED_IDS: "90000101",
  AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
};
const openjii = {
  BETTER_AUTH_URL: "http://localhost:3100",
  OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
  OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
  OPENJII_LOGIN_URL: "https://app.example.invalid/login",
};

const dev = {
  NODE_ENV: "production",
  LAB_ENVIRONMENT: "dev",
  AUTH_PROVIDERS: "openjii",
  BETTER_AUTH_URL: "https://lab.dev.openjii.org",
  OPENJII_AUTH_URL: "https://api.dev.openjii.org/api/v1/auth",
  OPENJII_LOGIN_URL: "https://dev.openjii.org/login",
  OPENJII_SESSION_COOKIE: "__Secure-better-auth.dev.session_token",
  OPENJII_ADMIN_ORG_ID: "2ec3531a-d938-408b-ab77-6cd47ad86e59",
};
const prod = {
  NODE_ENV: "production",
  LAB_ENVIRONMENT: "prod",
  AUTH_PROVIDERS: "github,openjii",
  ...github,
  BETTER_AUTH_URL: "https://lab.openjii.org",
  OPENJII_AUTH_URL: "https://api.openjii.org/api/v1/auth",
  OPENJII_LOGIN_URL: "https://openjii.org/login",
  OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
  OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
};

it("accepts each hosted environment and permits GitHub only in prod", () => {
  expect(configuredAuthProviders(dev)).toEqual(["openjii"]);
  expect(configuredAuthProviders(prod)).toEqual(["github", "openjii"]);
  expect(configuredAuthProviders({ ...prod, AUTH_PROVIDERS: "openjii" })).toEqual(["openjii"]);
  expect(configuredAuthProviders({ ...prod, AUTH_PROVIDERS: "github" })).toEqual(["github"]);
  expect(() =>
    configuredAuthProviders({
      ...dev,
      ...github,
      AUTH_PROVIDERS: "github,openjii",
    }),
  ).toThrow("only openJII");
});

it.each([
  "BETTER_AUTH_URL",
  "OPENJII_AUTH_URL",
  "OPENJII_LOGIN_URL",
  "OPENJII_SESSION_COOKIE",
  "OPENJII_ADMIN_ORG_ID",
] as const)("rejects a cross-environment %s in either direction", (name) => {
  expect(() => configuredAuthProviders({ ...dev, [name]: prod[name] })).toThrow(name);
  expect(() => configuredAuthProviders({ ...prod, [name]: dev[name] })).toThrow(name);
  expect(() =>
    configuredAuthProviders({ ...prod, AUTH_PROVIDERS: "github", [name]: dev[name] }),
  ).toThrow(name);
});

it.each([undefined, "", "staging", "DEV", "constructor"])(
  "rejects hosted environment %s",
  (stage) => {
    expect(() => configuredAuthProviders({ ...dev, LAB_ENVIRONMENT: stage })).toThrow(
      "LAB_ENVIRONMENT",
    );
    expect(() =>
      configuredAuthProviders({ ...prod, AUTH_PROVIDERS: "github", LAB_ENVIRONMENT: stage }),
    ).toThrow("LAB_ENVIRONMENT");
  },
);

it.each([undefined, "", "not-an-id", " 1beb5413-3b39-4d16-81b9-87ea686dfb45"])(
  "requires an explicit valid admin organization, even locally (%s)",
  (id) => {
    expect(() => configuredAuthProviders({ ...openjii, OPENJII_ADMIN_ORG_ID: id })).toThrow(
      "OPENJII_ADMIN_ORG_ID",
    );
  },
);

it("discovers complete local providers and supports explicitly selecting both", () => {
  expect(configuredAuthProviders(openjii)).toEqual(["openjii"]);
  expect(configuredAuthProviders({ ...github, ...openjii })).toEqual(["github", "openjii"]);
  expect(
    configuredAuthProviders({
      AUTH_PROVIDERS: "openjii,github",
      ...github,
      ...openjii,
    }),
  ).toEqual(["openjii", "github"]);
});
it("fails closed when production has no provider or a selected provider is incomplete", () => {
  expect(() => configuredAuthProviders({ NODE_ENV: "production" })).toThrow("at least one");
  expect(() =>
    configuredAuthProviders({
      AUTH_PROVIDERS: "github",
      ...github,
      AUTH_GITHUB_CLIENT_SECRET: "",
    }),
  ).toThrow("CLIENT_SECRET");
  expect(() => configuredAuthProviders({ AUTH_PROVIDERS: "github,openjii", ...github })).toThrow(
    "OPENJII_AUTH_URL",
  );
  expect(
    configuredAuthProviders({
      AUTH_PROVIDERS: "github",
      ...github,
      AUTH_GITHUB_ALLOWED_IDS: "",
    }),
  ).toEqual(["github"]);
});
it("refuses handles in either GitHub identity list and unsupported providers", () => {
  expect(() =>
    configuredAuthProviders({
      ...github,
      AUTH_GITHUB_ALLOWED_IDS: "fixture-member",
    }),
  ).toThrow("numeric IDs");
  expect(() =>
    configuredAuthProviders({
      ...github,
      AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "fixture-member",
    }),
  ).toThrow("numeric IDs");
  expect(() => configuredAuthProviders({ AUTH_PROVIDERS: "password" })).toThrow(
    "only github and openjii",
  );
});

it("rejects redirects, credentials, insecure nonlocal endpoints and cookie-cache names in configuration", () => {
  for (const settings of [
    { OPENJII_AUTH_URL: "http://api.openjii.org/api/v1/auth" },
    { OPENJII_AUTH_URL: "https://token:secret@api.openjii.org/api/v1/auth" },
    { OPENJII_AUTH_URL: "https://api.openjii.org/api/v1/auth?override=1" },
    { OPENJII_LOGIN_URL: "javascript:alert(1)" },
    { OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_data" },
  ])
    expect(() =>
      configuredAuthProviders({
        AUTH_PROVIDERS: "openjii",
        ...openjii,
        ...settings,
      }),
    ).toThrow();
  expect(() =>
    configuredAuthProviders({
      NODE_ENV: "production",
      AUTH_PROVIDERS: "openjii",
      ...openjii,
      OPENJII_AUTH_URL: "http://localhost:3020/api/v1/auth",
    }),
  ).toThrow();
  expect(
    configuredAuthProviders({
      AUTH_PROVIDERS: "openjii",
      OPENJII_AUTH_URL: "http://localhost:3020/api/v1/auth",
      OPENJII_LOGIN_URL: "http://localhost:3000/login",
      OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
    }),
  ).toEqual(["openjii"]);
});

it.each(["development", undefined, "production ", "test"])(
  "refuses hosted settings under NODE_ENV=%s",
  (mode) => {
    for (const settings of [dev, prod, { ...prod, AUTH_PROVIDERS: "github" }]) {
      const environment = { ...settings, NODE_ENV: mode };
      expect(() => configuredAuthProviders(environment)).toThrow("NODE_ENV=production");
      expect(() => openjiiConfig(environment)).toThrow("NODE_ENV=production");
    }
  },
);

it.each(["BETTER_AUTH_URL", "OPENJII_AUTH_URL", "OPENJII_LOGIN_URL"] as const)(
  "requires an exact hosted %s before URL normalization",
  (name) => {
    const url = prod[name];
    for (const changed of [
      url + "/",
      url.replace("openjii.org", "OpenJII.org"),
      url.replace("openjii.org", "openjii.org:443"),
      url.replace("https:", "http:"),
    ])
      expect(() => configuredAuthProviders({ ...prod, [name]: changed })).toThrow();
  },
);

it.each([undefined, ""])("requires hosted settings on a public origin with stage %s", (stage) => {
  for (const settings of [dev, prod]) {
    const other = settings === dev ? prod : dev;
    for (const mode of [undefined, "development", "test", "production "]) {
      const env = { ...settings, NODE_ENV: mode, LAB_ENVIRONMENT: stage };
      expect(() => configuredAuthProviders(env)).toThrow("LAB_ENVIRONMENT");
      expect(() =>
        configuredAuthProviders({
          ...env,
          OPENJII_SESSION_COOKIE: other.OPENJII_SESSION_COOKIE,
          OPENJII_AUTH_URL: other.OPENJII_AUTH_URL,
        }),
      ).toThrow("LAB_ENVIRONMENT");
    }
  }
});

it.each(["http://localhost:3100", "https://127.0.0.1:3100", "http://[::1]:3100"])(
  "allows unstaged local development at %s",
  (url) => {
    expect(configuredAuthProviders({ ...openjii, BETTER_AUTH_URL: url })).toEqual(["openjii"]);
  },
);

it.each([
  "https://localhost.example.org",
  "https://localhost@lab.openjii.org",
  "https://192.168.1.1",
])("requires hosted settings on non-loopback origin %s", (url) => {
  expect(() => configuredAuthProviders({ ...github, BETTER_AUTH_URL: url })).toThrow(
    "LAB_ENVIRONMENT",
  );
});

it.each([undefined, "", "  "])(
  "requires explicit production provider selection for sign-in and delivery (%s)",
  (value) => {
    for (const settings of [dev, prod]) {
      const env = { ...settings, AUTH_PROVIDERS: value };
      expect(() => configuredAuthProviders(env)).toThrow("AUTH_PROVIDERS");
      expect(() => providersForDelivery(env)).toThrow("AUTH_PROVIDERS");
    }
  },
);

it.each([undefined, ""])(
  "refuses a missing Lab origin with either public openJII endpoint (%s)",
  (origin) => {
    for (const endpoint of ["OPENJII_AUTH_URL", "OPENJII_LOGIN_URL"] as const) {
      const env = { BETTER_AUTH_URL: origin, [endpoint]: prod[endpoint] };
      expect(() => validateHostedSettings(env)).toThrow("BETTER_AUTH_URL");
      expect(() => providersForDelivery(env)).toThrow("BETTER_AUTH_URL");
      expect(() =>
        validateHostedSettings({
          ...env,
          [endpoint]: "http://localhost:3020/api/v1/auth",
        }),
      ).not.toThrow();
    }
  },
);
