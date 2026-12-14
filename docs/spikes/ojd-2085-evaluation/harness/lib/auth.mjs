import { createRequire } from "node:module";

import { loginLocal } from "../../../../../tooling/devkit/src/commands/login.ts";

export function assertLoopback(api) {
  const host = new URL(api).hostname;
  if (!["127.0.0.1", "localhost"].includes(host))
    throw new Error("The harness only drives a loopback stack");
  for (const v of ["DATABASE_URL", "AUTH_SECRET"])
    if (!process.env[v]) throw new Error(`${v} must point at the isolated stack`);
  if (!["127.0.0.1", "localhost"].includes(new URL(process.env.DATABASE_URL).hostname))
    throw new Error("DATABASE_URL must be the loopback eval database");
}

export async function postgres() {
  const require = createRequire(
    new URL("../../../../../tooling/devkit/package.json", import.meta.url),
  );
  const mod = await import(require.resolve("postgres"));
  return (mod.default ?? mod)(process.env.DATABASE_URL, { max: 1, idle_timeout: 1 });
}

/** Email OTP sign-in against the local stack; the cookie stays in memory. */
export async function signIn(api, email) {
  assertLoopback(api);
  // The eval signs in far more often than 5 times in 15 minutes; this is the disposable eval DB.
  const sql = await postgres();
  await sql`delete from sign_in_email_rate_limits`;
  await sql.end();
  return loginLocal(email, { env: { ...process.env, NEXT_PUBLIC_API_URL: api } });
}

export async function call(api, cookie, method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { cookie, "content-type": "application/json", origin: "http://localhost:3000" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} returned ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
