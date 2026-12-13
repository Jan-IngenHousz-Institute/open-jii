import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseConfig } from "./config.ts";
import * as schema from "./schema.ts";
import { rdsPassword } from "./secret-password.server.ts";
export function createDatabase(
	url: string,
	ca?: string,
	password?: () => Promise<string>,
) {
	const client = postgres(url, {
		max: 10,
		ssl: ca ? { ca, rejectUnauthorized: true } : false,
		...(password ? { password } : {}),
	});
	return {
		client,
		db: drizzle(client, { schema }),
		createSyncClient: () =>
			postgres(url, {
				max: 1,
				ssl: ca ? { ca, rejectUnauthorized: true } : false,
				...(password ? { password } : {}),
			}),
	};
}
let instance: ReturnType<typeof createDatabase> | undefined;
export function database() {
	const config = databaseConfig(process.env);
	instance ??= createDatabase(
		config.url,
		config.tls ? readFileSync(config.caFile, "utf8") : undefined,
		config.passwordSecretArn
			? rdsPassword(
					config.passwordSecretArn,
					process.env.DB_USER ?? "",
					process.env.AWS_REGION ?? "eu-central-1",
				)
			: undefined,
	);
	return instance;
}
export type Database = ReturnType<typeof createDatabase>["db"];
