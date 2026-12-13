import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import type postgres from "postgres";

// Only the offline migration task receives this password. Send a SCRAM verifier
// to Postgres so database statement/error logging cannot capture the plaintext.
export async function provisionRuntimePassword(
	client: postgres.Sql,
	password: string,
) {
	if (!/^[A-Za-z0-9]{32,128}$/.test(password))
		throw new Error(
			"Runtime database password must be 32–128 alphanumeric characters",
		);
	const salt = randomBytes(16);
	const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
	const clientKey = createHmac("sha256", salted).update("Client Key").digest();
	const storedKey = createHash("sha256").update(clientKey).digest("base64");
	const serverKey = createHmac("sha256", salted)
		.update("Server Key")
		.digest("base64");
	const verifier = `SCRAM-SHA-256$4096:${salt.toString("base64")}$${storedKey}:${serverKey}`;
	try {
		await client.unsafe(
			`ALTER ROLE equipment_runtime WITH LOGIN PASSWORD '${verifier}'`,
		);
	} catch {
		// postgres.js errors include the SQL query; do not propagate credentials.
		throw new Error("Runtime database password provisioning failed");
	}
}
