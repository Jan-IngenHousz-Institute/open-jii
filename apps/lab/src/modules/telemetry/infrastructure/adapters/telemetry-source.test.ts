import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fleetFixture } from "../../../../testing/fixtures/telemetry/fleet-fixture.ts";
import {
  aggregateTelemetryMeasurements,
  normalizeTelemetryRows,
} from "../../../../testing/fixtures/telemetry/reference.ts";
import { fleetScope, fleetStaleMinutes } from "../../core/rules/telemetry-config.ts";
import { dailySql, devicesSql, refreshSql } from "./fleet-sql.ts";
import { adaptFleetTables } from "./fleet-tables.server.ts";
import { createTelemetrySource } from "./telemetry-source.server.ts";
import type * as WarehouseReadinessModule from "./warehouse-readiness.server.ts";
import { WarehouseReadinessError } from "./warehouse-readiness.server.ts";

const driver = vi.hoisted(() => ({
  readiness: vi.fn(),
  connect: vi.fn(),
  openSession: vi.fn(),
  close: vi.fn(),
  sessionClose: vi.fn(),
  execute: vi.fn(),
  fetch: vi.fn(),
  operationClose: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("./warehouse-readiness.server.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof WarehouseReadinessModule>()),
  ensureWarehouseReady: driver.readiness,
}));
vi.mock("@databricks/sql", () => ({
  DBSQLClient: class {
    connect = driver.connect;
    openSession = driver.openSession;
    close = driver.close;
  },
}));

const now = new Date("2026-10-26T23:00:00.000Z");
const gateway = "AA:BB:CC:DD:EE:01",
  sensor = "10:20:30:40:50:60";
const fixture: { rows: Record<string, unknown>[] } = JSON.parse(
  await readFile("src/testing/fixtures/telemetry/source.json", "utf8"),
);
const legacyFixture: { rows: Record<string, unknown>[] } = JSON.parse(
  await readFile("src/testing/fixtures/telemetry/legacy.json", "utf8"),
);
function measurement(id: string, measureId: unknown, overrides: Record<string, unknown> = {}) {
  return {
    catalog: "open_jii_prod",
    row_id: id,
    device_id: gateway,
    device_name: "DREAM_AMBYTE_2",
    observed_at: "2026-10-26T10:00:00.000Z",
    payload: {
      schema: "ambit.trace/3",
      sensor_id: sensor,
      measure_id: measureId,
    },
    ...overrides,
  };
}
const environment = {
  DATABRICKS_HOST: "https://dbc-fixture.cloud.databricks.com",
  DATABRICKS_HTTP_PATH: "/sql/1.0/warehouses/1234567890abcdef",
  DATABRICKS_TOKEN: "fixture-token",
  TELEMETRY_FLEET_SCOPE: "prod",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.clearAllMocks();
  driver.readiness.mockResolvedValue(undefined);
  driver.connect.mockResolvedValue(undefined);
  driver.close.mockResolvedValue(undefined);
  driver.sessionClose.mockResolvedValue(undefined);
  driver.operationClose.mockResolvedValue(undefined);
  driver.cancel.mockResolvedValue(undefined);
  driver.fetch.mockReset().mockResolvedValue([]);
  driver.execute.mockResolvedValue({
    fetchAll: driver.fetch,
    close: driver.operationClose,
    cancel: driver.cancel,
  });
  driver.openSession.mockResolvedValue({
    executeStatement: driver.execute,
    close: driver.sessionClose,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("read-only telemetry normalization", () => {
  it.each(["sensor_id", "device_id", "deviceID"])(
    "normalizes legacy metadata.%s in observations and daily acquisitions",
    (spelling) => {
      const row = {
        ...measurement(`legacy-${spelling}`, 42),
        payload: {
          v: 2,
          tag: "MEASUREMENT",
          measure_id: 42,
          metadata: { [spelling]: sensor.toLowerCase().replaceAll(":", "") },
        },
      };
      expect(
        normalizeTelemetryRows([row], now).observations.find((r) => r.kind === "ambit"),
      ).toMatchObject({ canonicalId: sensor, lastSeenAt: row.observed_at });
      expect(
        aggregateTelemetryMeasurements([row], now).find((r) => r.kind === "ambit"),
      ).toMatchObject({ canonicalId: sensor, samples: 1 });
    },
  );
  it("preserves v3 then documented legacy precedence without guessing absent or positional ids", () => {
    const batch = normalizeTelemetryRows(legacyFixture.rows, now);
    expect(batch.observations.filter((r) => r.kind === "ambit").map((r) => r.canonicalId)).toEqual([
      sensor,
      "10:20:30:40:50:61",
      "10:20:30:40:50:62",
      "10:20:30:40:50:63",
      "10:20:30:40:50:64",
    ]);
    expect(batch.invalidIdentityCount).toBe(2);
    const daily = aggregateTelemetryMeasurements(legacyFixture.rows, now);
    expect(daily.filter((r) => r.kind === "ambit").reduce((sum, r) => sum + r.samples, 0)).toBe(5);
    expect(daily.find((r) => r.kind === "ambyte")?.samples).toBe(7);
  });
  it("keeps measurement, health, firmware, quality and kit times independent", () => {
    const batch = normalizeTelemetryRows(fixture.rows, now);
    const fault = batch.observations.find(
      (r) => r.kind === "ambyte" && r.health?.inputPresent === false,
    );
    expect(fault).toMatchObject({
      canonicalId: gateway,
      lastSeenAt: null,
      healthObservedAt: "2026-10-26T09:00:00.000Z",
      firmware: "2.6.1",
      firmwareObservedAt: "2026-10-26T09:00:00.000Z",
      attachedSensorIds: [sensor],
      attachmentsObservedAt: "2026-10-26T09:00:00.000Z",
      health: {
        inputPresent: false,
        batteryV: 3.3,
        storageBlocked: false,
        publishRefused: 0,
        clockSuspect: true,
      },
    });
    const sparse = batch.observations.find(
      (r) => r.healthObservedAt === "2026-10-26T09:30:00.000Z",
    );
    expect(sparse?.health).toMatchObject({ clockSuspect: false });
    expect(sparse?.health?.inputPresent).toBeUndefined();
    expect(sparse?.firmware).toBeUndefined();
    expect(sparse?.attachedSensorIds).toBeUndefined();
    const trace = batch.observations.find(
      (r) => r.kind === "ambit" && r.observedAt === "2026-10-26T10:00:00.000Z" && r.lastSeenAt,
    );
    expect(trace?.health).toBeUndefined();
    expect(trace?.qualityFault).toBeUndefined();
    expect(trace?.firmwareObservedAt).toBeUndefined();
    expect(batch.observations.find((r) => r.qualityObservedAt)?.qualityFault).toBe(false);
  });
  it("normalizes rig discoveries without measurement activity and ignores positional kit ids", () => {
    const batch = normalizeTelemetryRows(fixture.rows, now);
    expect(batch.observations.find((r) => r.discoveryOnly)).toMatchObject({
      kind: "ambit",
      canonicalId: "3C:DC:75:0B:F1:BC",
      lastSeenAt: null,
    });
    const positional = batch.observations.find(
      (r) => r.kind === "ambyte" && r.observedAt === "2026-10-26T11:00:00.000Z",
    );
    expect(positional?.attachedSensorIds).toBeUndefined();
    expect(
      batch.observations.find(
        (r) => r.kind === "ambyte" && r.observedAt === "2026-10-26T12:00:00.000Z",
      )?.attachedSensorIds,
    ).toEqual([]);
    expect(
      batch.observations.filter((r) => r.kind === "multispeq").map((r) => r.canonicalId),
    ).toEqual(["03:25:05:54"]);
    expect(batch.invalidIdentityCount).toBe(3);
    expect(batch.invalidTimestampCount).toBe(1);
    expect(batch.observations.every((r) => !r.observedAt.startsWith("+"))).toBe(true);
  });
  it("counts paired trace+spectrum once across catalogs with a consistent UTC day", () => {
    const trace = measurement("trace", 42, {
      observed_at: "2026-10-25T23:59:59.000Z",
    });
    const spectrum = measurement("spectrum", 42, {
      observed_at: "2026-10-26T00:00:01.000Z",
      payload: {
        schema: "ambit.spectrum/2",
        sensor_id: sensor,
        measure_id: 42,
      },
    });
    const duplicate = { ...trace, catalog: "open_jii_dev", row_id: "copy" };
    expect(aggregateTelemetryMeasurements([spectrum, duplicate, trace], now)).toEqual([
      {
        kind: "ambit",
        canonicalId: sensor,
        catalog: "open_jii_dev",
        day: "2026-10-25",
        samples: 1,
      },
      {
        kind: "ambyte",
        canonicalId: gateway,
        catalog: "open_jii_dev",
        day: "2026-10-25",
        samples: 1,
      },
    ]);
  });
  it("keeps different units and moved sensors on different gateways separate", () => {
    const rows = [
      measurement("first", 42),
      measurement("second", 42, {
        payload: {
          schema: "ambit.trace/3",
          sensor_id: "10:20:30:40:50:61",
          measure_id: 42,
        },
      }),
      measurement("moved", 42, { device_id: "AA:BB:CC:DD:EE:02" }),
    ];
    const daily = aggregateTelemetryMeasurements(rows, now);
    expect(daily.find((r) => r.kind === "ambit" && r.canonicalId === sensor)?.samples).toBe(2);
    expect(daily.find((r) => r.kind === "ambit" && r.canonicalId.endsWith(":61"))?.samples).toBe(1);
  });
  it("falls back to each stable row for missing/negative ids, never timestamps", () => {
    const rows = [
      measurement("missing-1", undefined),
      measurement("missing-2", undefined),
      measurement("negative-1", -1),
      measurement("negative-2", -1),
      measurement("zero-trace", 0),
      measurement("zero-spectrum", "000"),
    ];
    expect(aggregateTelemetryMeasurements(rows, now).find((r) => r.kind === "ambit")?.samples).toBe(
      5,
    );
  });
});

const contract = () => fleetFixture(fixture.rows, now);
function queueFleet(data = contract()) {
  driver.fetch
    .mockResolvedValueOnce(data.refresh_status)
    .mockResolvedValueOnce(data.devices)
    .mockResolvedValueOnce(data.device_status)
    .mockResolvedValueOnce(data.refresh_status);
}
function largeFleet(count: number) {
  const data = fleetFixture([measurement("one", 1)], now);
  const template = data.devices.find((row) => row.kind === "ambit");
  if (!template) throw new Error("Missing synthetic template");
  data.devices = Array.from({ length: Math.ceil(count / 91) }, (_, index) => ({
    ...template,
    canonical_id: `10:20:30:${index
      .toString(16)
      .padStart(6, "0")
      .replace(/(.{2})(?!$)/g, "$1:")}`.toUpperCase(),
  }));
  data.device_status = Array.from({ length: count }, (_, index) => {
    const day = new Date(now);
    day.setUTCDate(day.getUTCDate() - (index % 91));
    return {
      ...data.device_status[0],
      kind: "ambit",
      canonical_id: data.devices[Math.floor(index / 91)].canonical_id,
      day: day.toISOString().slice(0, 10),
      scope_counts: [
        {
          catalog_scope: "prod",
          window_days: 90,
          samples: index + 1,
          counts_by_catalog: [{ catalog: "open_jii_prod", samples: index + 1 }],
        },
      ],
    };
  });
  data.refresh_status[0].devices_count = data.devices.length;
  data.refresh_status[0].device_status_count = count;
  return data;
}

describe("shared fleet contract", () => {
  it("accounts for omitted rows and rejects an invalid, incomplete or mixed summary", () => {
    const full = contract();
    const marker = full.refresh_status[0];
    const summary = {
      contract_version: marker.contract_version,
      refresh_id: marker.refresh_id,
      window_start: marker.window_start,
      refreshed_at: full.devices[0].refreshed_at,
      omitted_rows: marker.devices_count,
      valid_key: true,
    };
    const daily = { ...summary, omitted_rows: marker.device_status_count };
    const read = (overrides: Record<string, unknown> = {}) =>
      adaptFleetTables([{ ...summary, ...overrides }], [daily], [marker], 2, "prod", now);
    expect(read()).toMatchObject({
      observations: [],
      daily: [],
      sourceRefresh: { cutoff: full.devices[0].refreshed_at },
    });
    expect(() => read({ omitted_rows: marker.devices_count + 1 })).toThrow("Fleet source mixed");
    expect(() => read({ refresh_id: "other-generation" })).toThrow("Fleet source mixed");
    expect(() => read({ valid_key: null })).toThrow("Fleet source mixed");
    expect(() => read({ valid_key: false })).toThrow("Fleet source invalid");
    expect(() => read({ omitted_rows: 0 })).toThrow("Fleet source invalid");
  });
  it.each(["prod", "dev", "combined"] as const)(
    "preserves synthetic observation and acquisition parity for %s in both windows",
    (scope) => {
      const rows = [...fixture.rows, ...legacyFixture.rows];
      const data = fleetFixture(rows, now);
      for (const days of [2, 90] as const) {
        const batch = adaptFleetTables(
          data.devices,
          data.device_status,
          data.refresh_status,
          days,
          scope,
          now,
        );
        const lower = new Date(now);
        lower.setUTCHours(0, 0, 0, 0);
        lower.setUTCDate(lower.getUTCDate() - days);
        const selected = rows.filter(
          (row) =>
            (scope === "combined" || row.catalog === `open_jii_${scope}`) &&
            typeof row.observed_at === "string" &&
            Date.parse(row.observed_at) >= lower.getTime(),
        );
        const observations = batch.observations.map(
          ({ firstSeenAt: _, ...observation }) => observation,
        );
        expect(JSON.parse(JSON.stringify(observations))).toEqual(
          JSON.parse(JSON.stringify(normalizeTelemetryRows(selected, now).observations)),
        );
        expect(
          batch.daily.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        ).toEqual(
          aggregateTelemetryMeasurements(selected, now).sort((a, b) =>
            JSON.stringify(a).localeCompare(JSON.stringify(b)),
          ),
        );
      }
    },
  );
  it("accepts Spark JSON that omits null struct fields", () => {
    const data = contract();
    const stripped = JSON.parse(
      JSON.stringify(data, (_key, value) => (value === null ? undefined : value)),
    );
    // The direct marker SELECT returns a nullable column; only to_json struct keys are omitted.
    stripped.refresh_status = data.refresh_status;
    expect(
      adaptFleetTables(
        stripped.devices,
        stripped.device_status,
        stripped.refresh_status,
        2,
        "prod",
        now,
      ),
    ).toEqual(
      adaptFleetTables(data.devices, data.device_status, data.refresh_status, 2, "prod", now),
    );
  });
  it("selects scope before MIN(catalog) attribution and window before deduplication", () => {
    const data = fleetFixture(
      [
        measurement("old-dev", 7, {
          catalog: "open_jii_dev",
          observed_at: "2026-10-23T23:59:00.000Z",
        }),
        measurement("new-prod", 7, { observed_at: "2026-10-24T00:00:00.000Z" }),
        measurement("new-dev", 7, {
          catalog: "open_jii_dev",
          observed_at: "2026-10-24T00:01:00.000Z",
        }),
      ],
      now,
    );
    const read = (scope: "prod" | "dev" | "combined", days: 2 | 90) =>
      adaptFleetTables(
        data.devices,
        data.device_status,
        data.refresh_status,
        days,
        scope,
        now,
      ).daily.filter((row) => row.kind === "ambit");
    expect(read("prod", 90)).toEqual([
      {
        kind: "ambit",
        canonicalId: sensor,
        catalog: "open_jii_prod",
        day: "2026-10-24",
        samples: 1,
      },
    ]);
    expect(read("combined", 90)[0]).toMatchObject({
      catalog: "open_jii_dev",
      day: "2026-10-23",
      samples: 1,
    });
    expect(read("combined", 2)[0]).toMatchObject({
      catalog: "open_jii_dev",
      day: "2026-10-24",
      samples: 1,
    });
    expect(read("prod", 2)[0].samples + read("dev", 2)[0].samples).toBe(2);
    expect(read("combined", 2)[0].samples).toBe(1);
  });
  it("preserves ordinal ties, sparse health and first-seen facts", () => {
    const data = fleetFixture([measurement("one", 1)], now);
    const row = data.devices[0];
    row.observations[0].health = {
      input_present: false,
      battery_v: 0,
      sd_io_lost: null,
      storage_blocked: null,
      publish_refused: null,
      clock_suspect: null,
    };
    row.observations[0].health_observed_at = now.toISOString();
    row.observations[0].firmware = "actual-heartbeat-firmware";
    row.observations[0].firmware_observed_at = now.toISOString();
    row.observations.push({
      ...row.observations[0],
      ordinal: 1,
      firmware: "later-tie",
      firmware_observed_at: now.toISOString(),
    });
    row.observations.reverse();
    for (const facts of row.scope_facts) facts.first_seen_at = "2026-10-24T00:00:00.000Z";
    const batch = adaptFleetTables(
      data.devices,
      data.device_status,
      data.refresh_status,
      2,
      "prod",
      now,
    );
    expect(batch.observations.filter((o) => o.kind === row.kind).map((o) => o.firmware)).toEqual([
      "actual-heartbeat-firmware",
      "later-tie",
    ]);
    expect(batch.observations[0]).toMatchObject({
      firstSeenAt: "2026-10-24T00:00:00.000Z",
      health: { inputPresent: false, batteryV: 0 },
    });
    expect(batch.observations[0].health).not.toHaveProperty("sdIoLost");
  });
  it("accepts a proven empty generation and zero-count daily facts", () => {
    const empty = fleetFixture([], now);
    expect(adaptFleetTables([], [], empty.refresh_status, 90, "prod", now)).toMatchObject({
      observations: [],
      daily: [],
    });
    const data = contract();
    for (const row of data.device_status)
      for (const count of row.scope_counts) {
        count.samples = 0;
        count.counts_by_catalog = [];
      }
    expect(
      adaptFleetTables(data.devices, data.device_status, data.refresh_status, 2, "prod", now).daily,
    ).toEqual([]);
  });
  it.each(["missing", "mixed", "counts", "version", "identity", "attribution"])(
    "rejects %s contract input atomically",
    (problem) => {
      const data = contract();
      if (problem === "missing") data.refresh_status = [];
      if (problem === "mixed") data.devices[0].refresh_id = "other";
      if (problem === "counts") data.refresh_status[0].device_status_count++;
      if (problem === "version") data.devices[0].contract_version = 2;
      if (problem === "identity") data.devices[0].canonical_id = "00:00:00:00:00:00";
      if (problem === "attribution")
        for (const fact of data.device_status[0].scope_counts) fact.samples++;
      expect(() =>
        adaptFleetTables(data.devices, data.device_status, data.refresh_status, 90, "prod", now),
      ).toThrow("Fleet source");
    },
  );
  it("rejects stale facts, supports a threshold override and anchors windows to the refresh UTC date", () => {
    const data = contract();
    const read = (time: Date, threshold?: number) =>
      adaptFleetTables(
        data.devices,
        data.device_status,
        data.refresh_status,
        2,
        "prod",
        time,
        threshold,
      );
    expect(() => read(new Date(now.getTime() + 30 * 60000 + 1))).toThrow("source stale");
    expect(read(new Date(now.getTime() + 30 * 60000))).toHaveProperty(
      "sourceRefresh.staleAfterMinutes",
      30,
    );
    expect(read(new Date(now.getTime() + 40 * 60000), 45)).toHaveProperty(
      "sourceRefresh.staleAfterMinutes",
      45,
    );
    const nearMidnight = new Date("2026-10-26T23:59:00.000Z");
    const boundary = fleetFixture(
      [measurement("boundary", 1, { observed_at: "2026-10-24T00:00:00.000Z" })],
      nearMidnight,
    );
    boundary.refresh_status[0].refreshed_at = "2026-10-27T00:00:00.000Z";
    expect(
      adaptFleetTables(
        boundary.devices,
        boundary.device_status,
        boundary.refresh_status,
        2,
        "prod",
        new Date("2026-10-27T00:01:00.000Z"),
      ).daily,
    ).toHaveLength(2);
  });
  it("derives nine-hour freshness from a three-hour producer marker without an override", () => {
    const data = contract();
    data.refresh_status[0].refresh_interval_minutes = 180;
    const read = (minutes: number) =>
      adaptFleetTables(
        data.devices,
        data.device_status,
        data.refresh_status,
        90,
        "prod",
        new Date(now.getTime() + minutes * 60000),
      );
    expect(read(372).sourceRefresh?.staleAfterMinutes).toBe(540);
    expect(read(540).sourceRefresh?.staleAfterMinutes).toBe(540);
    expect(() => read(540 + 1 / 60000)).toThrow("Fleet source stale");
  });
  it("reads offline fleet fixtures through the same adapter and forbids production", async () => {
    const source = createTelemetrySource({
      TELEMETRY_SOURCE: "fixtures",
      NODE_ENV: "test",
    });
    expect((await source.read(2)).observations.length).toBeGreaterThan(0);
    expect(() =>
      createTelemetrySource({
        TELEMETRY_SOURCE: "fixtures",
        NODE_ENV: "production",
      }),
    ).toThrow("forbidden");
    vi.stubEnv("NODE_ENV", "production");
    await expect(source.read(2)).rejects.toThrow("forbidden");
  });
});

describe("fleet transport boundaries", () => {
  it("uses only fixed fleet tables and rejects unsupported scopes and thresholds", () => {
    for (const sql of [devicesSql("prod", 2), dailySql("prod", 2, 4), refreshSql()]) {
      expect(sql).toContain("jii_data_platform.fleet.");
      expect(sql).not.toContain("centrum");
    }
    expect(fleetScope({})).toBe("prod");
    for (const invalid of ["both", "prod; DROP TABLE devices"])
      expect(() => fleetScope({ TELEMETRY_FLEET_SCOPE: invalid })).toThrow();
    for (const invalid of ["", "0", "-1", "Infinity", "10081"])
      expect(() => fleetStaleMinutes({ TELEMETRY_FLEET_STALE_MINUTES: invalid })).toThrow();
  });
  it.each([
    ["dev", 2],
    ["prod", 90],
    ["combined", 2],
  ] as const)("requests only the %s %i-day projection at the warehouse", async (scope, days) => {
    queueFleet();
    await createTelemetrySource({
      ...environment,
      TELEMETRY_FLEET_SCOPE: scope,
    }).read(days);
    const [, [devices], [daily]] = driver.execute.mock.calls;
    for (const sql of [devices, daily]) {
      expect(sql).toContain(`f.catalog_scope = '${scope}' AND f.window_days = ${days}`);
      expect(sql).toContain("count(*) AS omitted_rows");
    }
    expect(devices).toContain(`date_add(window_start, ${90 - days})`);
    expect(devices).toContain("transform(filter(observations");
    expect(devices).toContain("transform(filter(scope_facts");
    expect(daily).toContain("transform(filter(scope_counts");
  });
  it("builds lazily, uses verified TLS and reads the marker before and after compact tables", async () => {
    createTelemetrySource({});
    expect(driver.connect).not.toHaveBeenCalled();
    queueFleet();
    const batch = await createTelemetrySource({
      ...environment,
      DATABRICKS_CLIENT_ID: "fixture-client",
      DATABRICKS_CLIENT_SECRET: "fixture-secret",
    }).read(2);
    expect(batch.daily.length).toBeGreaterThan(0);
    expect(batch.invalidTimestampCount).toBeUndefined();
    expect(driver.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        authType: "databricks-oauth",
        tokenCacheEnabled: false,
        telemetryEnabled: false,
        checkServerCertificate: true,
      }),
    );
    expect(driver.openSession).toHaveBeenCalledWith({
      configuration: { TIMEZONE: "UTC", STATEMENT_TIMEOUT: "300" },
    });
    for (const [index, sentinel] of [2, 20001, 50001, 2].entries()) {
      expect(driver.execute.mock.calls[index][1]).toMatchObject({
        maxRows: sentinel,
        useCloudFetch: false,
      });
      expect(driver.execute.mock.calls[index][0]).toMatch(new RegExp(`LIMIT ${sentinel}$`));
    }
    expect(driver.operationClose).toHaveBeenCalledTimes(4);
    expect(driver.sessionClose).toHaveBeenCalledOnce();
    expect(driver.close).toHaveBeenCalledOnce();
  });
  it.each([32230, 50000])(
    "preserves all %i daily buckets within the existing budget",
    async (count) => {
      queueFleet(largeFleet(count));
      const batch = await createTelemetrySource(environment).read(90);
      expect(batch.daily).toHaveLength(count);
      expect(batch.daily.reduce((sum, row) => sum + row.samples, 0)).toBe(
        (count * (count + 1)) / 2,
      );
      expect(driver.cancel).not.toHaveBeenCalled();
    },
  );
  it.each(["devices", "daily"])(
    "rejects a %s overflow sentinel without partial reconciliation",
    async (table) => {
      const data = contract();
      driver.fetch.mockResolvedValueOnce(data.refresh_status);
      if (table === "devices")
        driver.fetch.mockResolvedValueOnce(Array(20001).fill(data.devices[0]));
      else
        driver.fetch
          .mockResolvedValueOnce(data.devices)
          .mockResolvedValueOnce(Array(50001).fill(data.device_status[0]));
      await expect(createTelemetrySource(environment).read(90)).rejects.toThrow(
        "Fleet source oversized",
      );
      expect(driver.cancel).toHaveBeenCalledOnce();
      expect(driver.execute).toHaveBeenCalledTimes(table === "devices" ? 2 : 3);
      expect(driver.sessionClose).toHaveBeenCalledOnce();
      expect(driver.close).toHaveBeenCalledOnce();
    },
  );
  it.each(["marker", "devices", "daily", "device count", "daily count"])(
    "retries a torn %s read and accepts only the consistent generation",
    async (problem) => {
      const data = contract();
      const torn = structuredClone(data);
      if (problem === "devices") torn.devices[0].refresh_id = "partial-generation";
      if (problem === "daily") torn.device_status[0].refresh_id = "partial-generation";
      if (problem === "device count") torn.refresh_status[0].devices_count++;
      if (problem === "daily count") torn.refresh_status[0].device_status_count++;
      driver.fetch
        .mockResolvedValueOnce(torn.refresh_status)
        .mockResolvedValueOnce(torn.devices)
        .mockResolvedValueOnce(torn.device_status)
        .mockResolvedValueOnce([
          {
            ...torn.refresh_status[0],
            ...(problem === "marker" ? { refresh_id: "partial-generation" } : {}),
          },
        ]);
      const consistent = fleetFixture([measurement("consistent", 42)], now);
      for (const row of [
        ...consistent.devices,
        ...consistent.device_status,
        ...consistent.refresh_status,
      ])
        row.refresh_id = "completed-generation";
      queueFleet(consistent);
      const reading = createTelemetrySource(environment).read(90);
      // Keep the regression failure handled while the test advances its clock.
      void reading.catch(() => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(driver.execute).toHaveBeenCalledTimes(4);
      expect(driver.operationClose).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(74999);
      expect(driver.execute).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(1);
      expect(await reading).toEqual(
        adaptFleetTables(
          consistent.devices,
          consistent.device_status,
          consistent.refresh_status,
          90,
          "prod",
          new Date(),
        ),
      );
      expect(driver.execute).toHaveBeenCalledTimes(8);
      expect(driver.operationClose).toHaveBeenCalledTimes(8);
      expect(driver.cancel).not.toHaveBeenCalled();
      expect(driver.readiness).toHaveBeenCalledOnce();
      expect(driver.connect).toHaveBeenCalledOnce();
      expect(driver.openSession).toHaveBeenCalledOnce();
      expect(driver.sessionClose).toHaveBeenCalledOnce();
      expect(driver.close).toHaveBeenCalledOnce();
    },
  );
  it("fails persistent torn generations after exactly three attempts and 150 seconds of waiting", async () => {
    const data = contract();
    data.devices[0].refresh_id = "partial-generation";
    for (let attempt = 0; attempt < 3; attempt++) queueFleet(data);
    const rejected = expect(createTelemetrySource(environment).read(90)).rejects.toMatchObject({
      name: "TelemetrySourceError",
      code: "mixed",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.execute).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(75000);
    expect(driver.execute).toHaveBeenCalledTimes(8);
    await vi.advanceTimersByTimeAsync(75000);
    await rejected;
    expect(Date.now() - now.getTime()).toBe(150000);
    expect(driver.execute).toHaveBeenCalledTimes(12);
    expect(driver.operationClose).toHaveBeenCalledTimes(12);
    expect(driver.sessionClose).toHaveBeenCalledOnce();
    expect(driver.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("can accept a consistent 2-day generation on the third attempt", async () => {
    const torn = contract();
    torn.devices[0].refresh_id = "partial-generation";
    queueFleet(torn);
    queueFleet(torn);
    const consistent = contract();
    queueFleet(consistent);
    const reading = createTelemetrySource(environment).read(2);
    void reading.catch(() => {});
    await vi.advanceTimersByTimeAsync(150000);
    expect(await reading).toEqual(
      adaptFleetTables(
        consistent.devices,
        consistent.device_status,
        consistent.refresh_status,
        2,
        "prod",
        new Date(),
      ),
    );
    expect(driver.execute).toHaveBeenCalledTimes(12);
    expect(driver.operationClose).toHaveBeenCalledTimes(12);
    expect(driver.readiness).toHaveBeenCalledOnce();
  });
  it("rechecks freshness after waiting and does not retry a newly stale marker", async () => {
    const torn = contract();
    torn.devices[0].refresh_id = "partial-generation";
    queueFleet(torn);
    queueFleet();
    const rejected = expect(
      createTelemetrySource({
        ...environment,
        TELEMETRY_FLEET_STALE_MINUTES: "1",
      }).read(90),
    ).rejects.toMatchObject({ code: "stale" });
    await vi.advanceTimersByTimeAsync(75000);
    await rejected;
    expect(driver.execute).toHaveBeenCalledTimes(5);
    expect(driver.operationClose).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not retry warehouse readiness failures or open a native session", async () => {
    const failure = new WarehouseReadinessError("deadline");
    driver.readiness.mockRejectedValueOnce(failure);
    await expect(createTelemetrySource(environment).read(90)).rejects.toBe(failure);
    expect(driver.readiness).toHaveBeenCalledOnce();
    expect(driver.connect).not.toHaveBeenCalled();
    expect(driver.execute).not.toHaveBeenCalled();
    expect(driver.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["missing", "stale", "invalid", "oversized"])(
    "does not retry a %s source error",
    async (problem) => {
      const data = contract();
      if (problem === "missing") data.refresh_status = [];
      if (problem === "stale") vi.setSystemTime(new Date(now.getTime() + 31 * 60000));
      if (problem === "invalid") data.devices[0].canonical_id = "invalid";
      if (problem === "oversized") data.devices = Array(20001).fill(data.devices[0]);
      queueFleet(data);
      await expect(createTelemetrySource(environment).read(90)).rejects.toMatchObject({
        name: "TelemetrySourceError",
        code: problem,
      });
      expect(driver.execute).toHaveBeenCalledTimes(
        problem === "invalid" ? 4 : problem === "oversized" ? 2 : 1,
      );
      expect(vi.getTimerCount()).toBe(0);
      expect(driver.sessionClose).toHaveBeenCalledOnce();
      expect(driver.close).toHaveBeenCalledOnce();
    },
  );
  it.each(["fetch", "cleanup"])(
    "stops retrying and cleans up if the next attempt's %s fails",
    async (problem) => {
      const data = contract();
      data.devices[0].refresh_id = "partial-generation";
      queueFleet(data);
      if (problem === "fetch") driver.fetch.mockRejectedValueOnce(new Error("fixture-secret"));
      else {
        queueFleet();
        for (let index = 0; index < 4; index++)
          driver.operationClose.mockResolvedValueOnce(undefined);
        driver.operationClose.mockRejectedValueOnce(new Error("fixture-secret"));
      }
      const rejected = expect(createTelemetrySource(environment).read(90)).rejects.toThrow(
        "Databricks telemetry read failed",
      );
      await vi.advanceTimersByTimeAsync(75000);
      await rejected;
      expect(driver.execute).toHaveBeenCalledTimes(5);
      expect(driver.operationClose).toHaveBeenCalledTimes(5);
      expect(driver.cancel).toHaveBeenCalledTimes(problem === "fetch" ? 1 : 0);
      expect(driver.sessionClose).toHaveBeenCalledOnce();
      expect(driver.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it("keeps normal native budgets after a 575-second readiness wait and fails an ordinary query without extending them", async () => {
    driver.readiness.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + 575000));
    });
    driver.fetch.mockRejectedValueOnce(new Error("synthetic-native-timeout"));
    await expect(createTelemetrySource(environment).read(90)).rejects.toThrow(
      "Databricks telemetry read failed",
    );
    expect(driver.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        socketTimeout: 120000,
        retriesTimeout: 120000,
        retryMaxAttempts: 2,
      }),
    );
    expect(driver.openSession).toHaveBeenCalledWith({
      configuration: { TIMEZONE: "UTC", STATEMENT_TIMEOUT: "300" },
    });
    expect(driver.execute).toHaveBeenCalledOnce();
    expect(driver.cancel).toHaveBeenCalledOnce();
  });
  it("sanitizes fetch and cleanup errors and closes every owned resource", async () => {
    driver.fetch.mockRejectedValueOnce(new Error("fixture-token sensitive payload"));
    await expect(createTelemetrySource(environment).read(2)).rejects.toThrow(
      "Databricks telemetry read failed",
    );
    expect(driver.cancel).toHaveBeenCalledOnce();
    expect(driver.operationClose).toHaveBeenCalledOnce();
    expect(driver.sessionClose).toHaveBeenCalledOnce();
    expect(driver.close).toHaveBeenCalledOnce();
    queueFleet();
    driver.operationClose.mockRejectedValueOnce(new Error("fixture-secret"));
    await expect(createTelemetrySource(environment).read(2)).rejects.toThrow(
      "Databricks telemetry read failed",
    );
  });
  it("closes a failed connection and rejects untrusted host/path before connecting", async () => {
    driver.connect.mockRejectedValueOnce(new Error("fixture-token"));
    await expect(createTelemetrySource(environment).read(2)).rejects.toThrow(
      "Databricks telemetry read failed",
    );
    expect(driver.close).toHaveBeenCalledOnce();
    await expect(
      createTelemetrySource({
        ...environment,
        DATABRICKS_HOST: "https://example.com",
      }).read(2),
    ).rejects.toThrow("configuration");
    expect(driver.connect).toHaveBeenCalledTimes(1);
  });
});
