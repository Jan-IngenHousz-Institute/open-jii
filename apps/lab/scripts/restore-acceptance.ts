import { eq, sql } from "drizzle-orm";
/** Offline recovery acceptance; shipped as a CLI only, never an HTTP endpoint. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type postgres from "postgres";
import { z } from "zod";

import { database } from "../src/db/client.server.ts";
import type { Database } from "../src/db/client.server.ts";
import * as s from "../src/db/schema.ts";
import { executeWorkflow } from "../src/modules/equipment/application/services/register-workflow.server.ts";
import { readRegister } from "../src/modules/equipment/application/use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../src/modules/equipment/application/use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { configuredAuthProviders } from "../src/modules/identity/core/rules/auth-config.server.ts";

export function assertDrillEnvironment(env: Record<string, string | undefined>) {
  const run = env.RESTORE_DRILL_RUN ?? "";
  if (
    !/^\d+-\d+$/.test(run) ||
    env.RESTORE_DRILL_CLUSTER !== `jii-instrument-tracking-drill-${run}` ||
    !env.DB_HOST?.startsWith(`jii-instrument-tracking-drill-${run}.`) ||
    env.DATABASE_URL ||
    env.DB_SECRET_ARN ||
    env.DB_RUNTIME_PASSWORD ||
    !env.DB_PASSWORD ||
    !env.DB_USER ||
    env.DB_USER === "equipment_runtime" ||
    env.TELEMETRY_SOURCE !== "disabled" ||
    env.SYNC_INTERVAL_MINUTES !== "0" ||
    env.NOTIFICATIONS_DELIVERY !== "disabled" ||
    env.NOTIFICATIONS_EMAIL_ADAPTER !== "disabled" ||
    Object.keys(env).some((key) => /DATABRICKS|WEBHOOK|SMTP|SES_/.test(key))
  )
    throw new Error("Refusing recovery acceptance outside an isolated drill task");

  return run;
}

export function assertLoginRendering(
  html: string,
  policy: string | null,
  providers: ReturnType<typeof configuredAuthProviders>,
) {
  const buttons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)].map((match) =>
    match[1].replace(/<[^>]*>/g, ""),
  );
  const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
  const scripts = [...html.matchAll(/<script([^>]*)>/g)];
  if (
    !providers.length ||
    providers.some(
      (provider) =>
        !buttons.some((text) => text.trim().endsWith(provider === "github" ? "GitHub" : "openJII")),
    ) ||
    !nonce ||
    !scripts.length ||
    scripts.some((script) => !script[1].includes(`nonce="${nonce}"`))
  ) {
    throw new Error("Restored login or nonce CSP did not render correctly");
  }
}

export async function stopRestoreServer(server: ChildProcess, timeoutMs = 10000) {
  if (!server.pid || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, "exit");
  const timer = setTimeout(() => server.kill("SIGKILL"), timeoutMs);
  timer.unref();
  server.kill("SIGTERM");
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

export const restoreFailureReasons = {
  environment: "restore acceptance environment is not an isolated drill",
  "database-connection": "restored database configuration failed",
  "server-start": "restore SSR process could not start",
  "database-health": "restored SSR database health check failed",
  liveness: "restored SSR liveness check failed",
  "login-render": "restored login or nonce CSP did not render correctly",
  "register-read": "restored register could not be read",
  "empty-register":
    "restored register has no assets at the restore point; import inventory before measuring recovery",
  "register-history": "restored asset history is missing or unreadable",
  "custody-integrity": "restored custody references an unknown unit",
  "domain-protections": "restored domain protections are missing or unreadable",
  "audited-write": "restored transaction-owning domain service rejected the audited write",
  "audit-readback": "restored audited write could not be verified",
  shutdown: "restore acceptance process cleanup failed",
  unexpected: "restore acceptance failed before a stage was identified",
} as const;

type RestoreFailureCode = keyof typeof restoreFailureReasons;
export class RestoreAcceptanceFailure extends Error {
  readonly code: RestoreFailureCode;
  constructor(code: RestoreFailureCode) {
    super(restoreFailureReasons[code]);
    this.code = code;
  }
}

export function restoreFailureMarker(error: unknown) {
  const code = error instanceof RestoreAcceptanceFailure ? error.code : "unexpected";
  return `RESTORE_DRILL failure ${code}`;
}

export async function acceptRestoredData(db: Database, client: postgres.Sql, run: string) {
  let stage: RestoreFailureCode = "register-read";
  try {
    const register = await readRegister(db);
    const asset = register.assets[0];
    if (!asset) throw new RestoreAcceptanceFailure("empty-register");
    stage = "register-history";
    if (!(await readTimeline(db, asset.assetTag)).length)
      throw new RestoreAcceptanceFailure("register-history");
    stage = "custody-integrity";
    if (register.allocations.some((a) => !register.assets.some((unit) => unit.id === a.assetId)))
      throw new Error("Restored custody has an unknown unit");
    stage = "domain-protections";
    const constraints =
      await client`select conname from pg_constraint where conname = 'allocations_no_overlap'`;
    const triggers =
      await client`select tgname from pg_trigger where not tgisinternal and tgenabled != 'D' and tgrelid = 'events'::regclass`;
    if (!constraints.length || !triggers.length)
      throw new Error("Restored domain protections missing");
    // The explicitly offline actor has no account or sign-in credentials.
    const actor = `system:restore-drill:${run}`;
    const note = `Recovery acceptance ${run}`;
    stage = "audited-write";
    await executeWorkflow(
      db,
      { id: actor, role: "user" },
      { action: "note", tag: asset.assetTag, notes: note },
    );
    stage = "audit-readback";
    const events = await db
      .select({ id: s.events.id })
      .from(s.events)
      .where(eq(s.events.actor, actor));
    if (events.length !== 1) throw new Error("Restored audited write failed");
    await db.execute(sql`select 1`);
  } catch (error) {
    throw error instanceof RestoreAcceptanceFailure ? error : new RestoreAcceptanceFailure(stage);
  }
}

export async function acceptRestore() {
  let stage: RestoreFailureCode = "environment";
  try {
    const run = assertDrillEnvironment(process.env);
    const providers = configuredAuthProviders(process.env);
    stage = "database-connection";
    const { db, client } = database();
    let server: ChildProcess | undefined;
    let shutdownFailed = false;
    try {
      stage = "server-start";
      server = spawn("node", [".output/server/index.mjs"], {
        stdio: "inherit",
      });
      let spawnFailed = false;
      server.on("error", () => {
        spawnFailed = true;
      });
      stage = "database-health";
      let healthy = false;
      for (let attempt = 0; attempt < 120; attempt++) {
        if (spawnFailed) throw new RestoreAcceptanceFailure("server-start");
        if (server.exitCode !== null) throw new Error("Recovery server exited");
        try {
          const response = await fetch("http://127.0.0.1:3000/api/health");
          const health = z
            .object({ ok: z.literal(true), db: z.literal(true) })
            .safeParse(await response.json());
          if (response.ok && health.success) {
            healthy = true;
            break;
          }
        } catch {
          /* Server may still be starting. */
        }
        await sleep(1000);
      }
      if (!healthy) throw new Error("Restored application did not become healthy");
      stage = "liveness";
      const live = await fetch("http://127.0.0.1:3000/api/live");
      if (!live.ok || !z.object({ ok: z.literal(true) }).safeParse(await live.json()).success)
        throw new Error("Restored process liveness failed");
      stage = "login-render";
      const login = await fetch("http://127.0.0.1:3000/login");
      if (!login.ok) throw new Error("Restored login did not render");
      assertLoginRendering(
        await login.text(),
        login.headers.get("content-security-policy"),
        providers,
      );
      console.info(`RESTORE_DRILL appHealthy ${new Date().toISOString()}`);
      await acceptRestoredData(db, client, run);
      console.info(`RESTORE_DRILL acceptance ${new Date().toISOString()}`);
    } finally {
      try {
        await Promise.all([
          ...(server ? [stopRestoreServer(server)] : []),
          client.end({ timeout: 5 }),
        ]);
      } catch {
        shutdownFailed = true;
      }
    }
    if (shutdownFailed) throw new RestoreAcceptanceFailure("shutdown");
  } catch (error) {
    throw error instanceof RestoreAcceptanceFailure ? error : new RestoreAcceptanceFailure(stage);
  }
}

if (import.meta.main) {
  acceptRestore().catch((error: unknown) => {
    console.error(restoreFailureMarker(error));
    if (error instanceof RestoreAcceptanceFailure) console.error(error.message);
    process.exitCode = 1;
  });
}
