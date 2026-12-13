import { expect, it } from "vitest";
import { configuredAuthProviders } from "./auth-config.server.ts";

const github = {
	AUTH_GITHUB_CLIENT_ID: "fixture-client-id",
	AUTH_GITHUB_CLIENT_SECRET: "fixture-secret",
	AUTH_GITHUB_ALLOWED_IDS: "90000101",
	AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
};
const openjii = {
	OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
	OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
	OPENJII_LOGIN_URL: "https://app.example.invalid/login",
};

it("allows GitHub-only production without depending on unselected OIDC metadata", () => {
	expect(
		configuredAuthProviders({
			NODE_ENV: "production",
			AUTH_PROVIDERS: "github",
			...github,
			OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
		}),
	).toEqual(["github"]);
});
it("discovers complete local providers and supports explicitly selecting both", () => {
	expect(configuredAuthProviders(openjii)).toEqual(["openjii"]);
	expect(configuredAuthProviders({ ...github, ...openjii })).toEqual([
		"github",
		"openjii",
	]);
	expect(
		configuredAuthProviders({
			AUTH_PROVIDERS: "openjii,github",
			...github,
			...openjii,
		}),
	).toEqual(["openjii", "github"]);
});
it("fails closed when production has no provider or a selected provider is incomplete", () => {
	expect(() => configuredAuthProviders({ NODE_ENV: "production" })).toThrow(
		"at least one",
	);
	expect(() =>
		configuredAuthProviders({
			AUTH_PROVIDERS: "github",
			...github,
			AUTH_GITHUB_CLIENT_SECRET: "",
		}),
	).toThrow("CLIENT_SECRET");
	expect(() =>
		configuredAuthProviders({ AUTH_PROVIDERS: "github,openjii", ...github }),
	).toThrow("OPENJII_AUTH_URL");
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
			OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
		}),
	).toEqual(["openjii"]);
});
