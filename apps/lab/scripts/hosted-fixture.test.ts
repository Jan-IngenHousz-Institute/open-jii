import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { hostedFixture, hostedProcessArgs } from "./hosted-fixture.ts";

it.each(["bootstrap", "notifications", "privacy"])(
	"rejects mixed hosted settings before %s accesses the database",
	(name) => {
		const result = spawnSync(process.execPath, [
			...hostedProcessArgs(`scripts/${name}.ts`), ...(name === "privacy" ? ["cleanup"] : []),
		], {
			env: {
				...hostedFixture,
				OPENJII_SESSION_COOKIE: "__Secure-better-auth.dev.session_token",
				NODE_ENV: "production",
				AUTH_PROVIDERS: "openjii",
				NOTIFICATIONS_DELIVERY: "disabled",
			},
			encoding: "utf8",
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("OPENJII_SESSION_COOKIE does not match LAB_ENVIRONMENT");
	},
);

it("blocks upstream fetches when a hosted probe has no local provider", () => {
	const [flag, guard] = hostedProcessArgs();
	const result = spawnSync(process.execPath, [
		"--import", "data:text/javascript,globalThis.fetch=()=>process.exit(2)",
		flag, guard, "--input-type=module", "--eval",
		`import assert from "node:assert/strict";
		await assert.rejects(fetch(process.env.OPENJII_AUTH_URL + "/get-session"), /Unexpected request/);`,
	], { env: hostedFixture });
	expect(result.status).toBe(0);
});
