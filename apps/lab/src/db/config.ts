export function databaseConfig(env: Record<string, string | undefined>) {
	let url = env.DATABASE_URL;
	const splitConfig = !url;
	if (!url) {
		for (const key of ["DB_HOST", "DB_NAME", "DB_USER"])
			if (!env[key])
				throw new Error(`${key} is required when DATABASE_URL is absent`);
		if (!env.DB_PASSWORD && !env.DB_SECRET_ARN)
			throw new Error(
				"DB_PASSWORD or DB_SECRET_ARN is required when DATABASE_URL is absent",
			);
		const parsed = new URL("postgresql://localhost");
		parsed.hostname = env.DB_HOST ?? "";
		parsed.port = env.DB_PORT ?? "5432";
		parsed.username = env.DB_USER ?? "";
		parsed.password = env.DB_PASSWORD ?? "";
		parsed.pathname = `/${encodeURIComponent(env.DB_NAME ?? "")}`;
		url = parsed.toString();
	}
	return {
		url,
		passwordSecretArn: splitConfig ? env.DB_SECRET_ARN : undefined,
		tls: env.DB_SSL === "true" || (splitConfig && env.DB_SSL !== "false"),
		caFile: env.DB_TLS_CA_FILE ?? "/app/certs/eu-central-1-bundle.pem",
	};
}
