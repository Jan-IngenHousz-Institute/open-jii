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
export function configuredAuthProviders(
	env: Record<string, string | undefined>,
): LoginProvider[] {
	const selected = env.AUTH_PROVIDERS?.trim()
		? env.AUTH_PROVIDERS.split(",").map((value) => value.trim())
		: [
				...(env.AUTH_GITHUB_CLIENT_ID && env.AUTH_GITHUB_CLIENT_SECRET
					? ["github"]
					: []),
				...(env.OPENJII_AUTH_URL &&
				env.OPENJII_SESSION_COOKIE &&
				env.OPENJII_LOGIN_URL
					? ["openjii"]
					: []),
			];
	const providers: LoginProvider[] = [];
	for (const provider of new Set(selected)) {
		if (provider !== "github" && provider !== "openjii")
			throw new Error("AUTH_PROVIDERS supports only github and openjii");
		const required =
			provider === "github"
				? ["AUTH_GITHUB_CLIENT_ID", "AUTH_GITHUB_CLIENT_SECRET"]
				: ["OPENJII_AUTH_URL", "OPENJII_SESSION_COOKIE", "OPENJII_LOGIN_URL"];
		for (const name of required)
			if (!env[name]?.trim())
				throw new Error(`Selected ${provider} requires ${name}`);
		if (provider === "github") {
			githubIds(env.AUTH_GITHUB_ALLOWED_IDS);
			githubIds(env.AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS);
		} else {
			openjiiConfig(env);
		}
		providers.push(provider);
	}
	if (!providers.length && env.NODE_ENV === "production")
		throw new Error(
			"Production requires at least one configured login provider",
		);
	return providers;
}

export type OpenjiiConfig = {
	authUrl: string;
	cookieName: string;
	loginUrl: string;
};
export function openjiiConfig(
	env: Record<string, string | undefined>,
): OpenjiiConfig {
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
			throw new Error(
				"openJII endpoints require HTTPS, or local HTTP in development",
			);
	}
	const cookieName = env.OPENJII_SESSION_COOKIE ?? "";
	if (
		!/^(?:__Secure-)?better-auth\.[a-z0-9-]+\.session_token$/.test(cookieName)
	)
		throw new Error("Invalid openJII session cookie name");
	if (
		env.NODE_ENV === "production" &&
		cookieName !== "__Secure-better-auth.prod.session_token"
	)
		throw new Error(
			"Production requires the openJII production session cookie",
		);
	return {
		authUrl: auth.href.replace(/\/$/, ""),
		cookieName,
		loginUrl: login.href,
	};
}
