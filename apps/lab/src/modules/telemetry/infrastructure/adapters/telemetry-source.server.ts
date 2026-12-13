import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { TelemetryBatch } from "../../core/models/telemetry.ts";
import type { TelemetrySource } from "../../core/ports/telemetry-source.port.ts";
import { fleetScope, fleetStaleMinutes } from "../../core/rules/telemetry-config.ts";
import { dailySql, devicesSql, refreshSql, telemetryRowLimits } from "./fleet-sql.ts";
import {
  adaptFleetTables,
  readFleetRefresh,
  sameFleetRefresh,
  TelemetrySourceError,
} from "./fleet-tables.server.ts";
import { ensureWarehouseReady, WarehouseReadinessError } from "./warehouse-readiness.server.ts";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function createTelemetrySource(
  environment: Record<string, string | undefined> = process.env,
): TelemetrySource {
  const scope = fleetScope(environment);
  const staleMinutes = fleetStaleMinutes(environment);
  if (environment.TELEMETRY_SOURCE === "fixtures") {
    if (environment.NODE_ENV === "production" || process.env.NODE_ENV === "production")
      throw new Error("Fixture telemetry is forbidden in production");
    return {
      async read(windowDays) {
        if (environment.NODE_ENV === "production" || process.env.NODE_ENV === "production")
          throw new Error("Fixture telemetry is forbidden in production");
        if (![2, 90].includes(windowDays)) throw new Error("Invalid telemetry window");
        const data = object(
          JSON.parse(
            await readFile(
              resolve(
                process.cwd(),
                environment.TELEMETRY_FIXTURE_FILE || "src/testing/fixtures/telemetry/fleet.json",
              ),
              "utf8",
            ),
          ),
        );
        return adaptFleetTables(
          data.devices,
          data.device_status,
          data.refresh_status,
          windowDays,
          scope,
          new Date(),
          staleMinutes,
        );
      },
    };
  }
  if (environment.TELEMETRY_SOURCE && environment.TELEMETRY_SOURCE !== "databricks")
    throw new Error("Unsupported telemetry source");
  return {
    async read(windowDays) {
      const host = new URL(environment.DATABRICKS_HOST || "https://invalid.local");
      const path = environment.DATABRICKS_HTTP_PATH || "";
      if (
        host.protocol !== "https:" ||
        !host.hostname.endsWith(".cloud.databricks.com") ||
        host.username ||
        host.password ||
        host.port ||
        host.pathname !== "/" ||
        host.search ||
        host.hash ||
        !/^\/sql\/1\.0\/warehouses\/[a-f0-9]+$/i.test(path)
      )
        throw new Error("Invalid Databricks warehouse configuration");
      const clientId = environment.DATABRICKS_CLIENT_ID,
        clientSecret = environment.DATABRICKS_CLIENT_SECRET,
        token = environment.DATABRICKS_TOKEN;
      if ((clientId && !clientSecret) || (!clientId && clientSecret) || (!clientId && !token))
        throw new Error("Missing Databricks service credentials");
      const { DBSQLClient } = await import("@databricks/sql");
      const client = new DBSQLClient({ logger: { log() {} } });
      let session: Awaited<ReturnType<typeof client.openSession>> | undefined;
      let failure: Error | undefined;
      let batch: TelemetryBatch | undefined;
      try {
        await ensureWarehouseReady({
          origin: host.origin,
          path,
          clientId,
          clientSecret,
          token,
        });
        await client.connect({
          host: host.hostname,
          path,
          checkServerCertificate: true,
          telemetryEnabled: false,
          preserveBigNumericPrecision: true,
          socketTimeout: 120_000,
          retryMaxAttempts: 2,
          retriesTimeout: 120_000,
          ...(clientId && clientSecret
            ? {
                authType: "databricks-oauth" as const,
                oauthClientId: clientId,
                oauthClientSecret: clientSecret,
                tokenCacheEnabled: false,
              }
            : { authType: "access-token" as const, token: token ?? "" }),
        });
        session = await client.openSession({
          configuration: { TIMEZONE: "UTC", STATEMENT_TIMEOUT: "300" },
        });
        const query = async (sql: string, kind: keyof typeof telemetryRowLimits) => {
          if (!session) throw new Error("Missing SQL session");
          const limit = telemetryRowLimits[kind];
          const operation = await session.executeStatement(sql, {
            runAsync: true,
            maxRows: limit + 1,
            useCloudFetch: false,
          });
          let queryFailure: Error | undefined;
          let rows: object[] = [];
          try {
            rows = await operation.fetchAll();
            if (rows.length > limit) throw new TelemetrySourceError("oversized");
          } catch (error) {
            queryFailure =
              error instanceof TelemetrySourceError
                ? error
                : new Error("Databricks telemetry query failed");
            await operation.cancel().catch(() => {});
          } finally {
            try {
              await operation.close();
            } catch {
              queryFailure ??= new Error("Databricks telemetry operation cleanup failed");
            }
          }
          if (queryFailure) throw queryFailure;
          return rows;
        };
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const before = await query(refreshSql(), "refresh");
            const marker = readFleetRefresh(before, new Date(), staleMinutes);
            const devices = await query(devicesSql(scope, windowDays), "devices");
            const daily = await query(dailySql(scope, windowDays, marker.devices_count), "daily");
            const after = await query(refreshSql(), "refresh");
            if (!sameFleetRefresh(marker, readFleetRefresh(after, new Date(), staleMinutes)))
              throw new TelemetrySourceError("mixed");
            batch = adaptFleetTables(
              devices,
              daily,
              before,
              windowDays,
              scope,
              new Date(),
              staleMinutes,
            );
            break;
          } catch (error) {
            if (!(error instanceof TelemetrySourceError) || error.code !== "mixed" || attempt === 3)
              throw error;
            // Entity views publish before the completion marker. All operations
            // are closed before validation, so this clean session can be reused.
            // Retry every table; never reconcile any part of a torn generation.
            await new Promise((resolve) => setTimeout(resolve, 75_000));
          }
        }
      } catch (error) {
        failure =
          error instanceof TelemetrySourceError || error instanceof WarehouseReadinessError
            ? error
            : new Error("Databricks telemetry read failed");
      } finally {
        let cleanupFailed = false;
        try {
          await session?.close();
        } catch {
          cleanupFailed = true;
        }
        try {
          await client.close();
        } catch {
          cleanupFailed = true;
        }
        if (cleanupFailed) failure ??= new Error("Databricks telemetry connection cleanup failed");
      }
      if (failure) throw failure;
      if (!batch) throw new Error("Missing telemetry result");
      return batch;
    },
  };
}
