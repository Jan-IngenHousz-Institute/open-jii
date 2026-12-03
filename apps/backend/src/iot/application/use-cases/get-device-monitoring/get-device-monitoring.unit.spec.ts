import { Logger } from "@nestjs/common";
import { fromPartial } from "@total-typescript/shoehorn";

import type { DevicePower } from "@repo/api/domains/iot/device-power.schema";
import { zDeviceMonitoring } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { AppError, assertSuccess, failure, success } from "../../../../common/utils/fp-utils.ts";
import type { DatabricksPort } from "../../../core/ports/databricks.port.ts";
import { DeviceDataSourceService } from "../../services/device-data-source.service.ts";
import { GetDeviceMonitoringUseCase } from "./get-device-monitoring.ts";

const from = "2026-01-01T00:00:00Z";
const to = "2026-01-01T04:00:00Z";

function setup(power: DevicePower, deviceType: IotDevice["deviceType"] = "ambyte") {
  const getDevicePower = vi
    .fn<DatabricksPort["getDevicePower"]>()
    .mockResolvedValue(success(power));
  const databricks = fromPartial<DatabricksPort>({ getDevicePower });
  const dataSource = new DeviceDataSourceService(
    fromPartial({}),
    fromPartial({ isStoreFailure: () => false }),
    databricks,
  );
  const device = success(fromPartial<IotDevice>({ thingName: "synthetic-unit", deviceType }));
  const sessions = success({ events: [], sessions: [], uptimePercent: 75, truncated: false });
  const findById = vi.fn().mockResolvedValue(device);
  const getDeviceSessions = vi.fn().mockResolvedValue(sessions);
  const listReadableExperiments = vi.fn().mockResolvedValue(success(["readable-experiment"]));
  const useCase = new GetDeviceMonitoringUseCase(
    dataSource,
    fromPartial({ findById }),
    fromPartial({ list: listReadableExperiments }),
    fromPartial({ execute: getDeviceSessions }),
    fromPartial({ execute: () => Promise.resolve(success([])) }),
    fromPartial({
      execute: () => Promise.resolve(success([{ bucketStart: from, averageBattery: 85 }])),
    }),
    fromPartial({
      execute: () =>
        Promise.resolve(
          success({
            totalMeasurements: 1,
            withGps: 0,
            withBattery: 1,
            workbookRuns: 0,
            firmwareMix: [],
            protocolMix: [],
            workbookMix: [],
            macroMix: [],
          }),
        ),
    }),
    fromPartial({ execute: () => Promise.resolve(success([])) }),
    fromPartial({ execute: () => Promise.resolve(success([])) }),
    databricks,
  );
  return {
    useCase,
    getDevicePower,
    findById,
    getDeviceSessions,
    listReadableExperiments,
    device,
    sessions,
  };
}

describe("monitoring power response assembly", () => {
  it("keeps protection separate from connectivity and legacy battery units", async () => {
    const power: DevicePower = {
      latest: {
        capturedAt: "2026-01-01T03:00:00.000Z",
        valid: true,
        reason: "ok",
        batteryV: 0,
        systemV: 4.1,
        chargeStatus: 2,
        chargeMa: 122,
        protection: {
          state: "no_flash",
          reason: "low_voltage",
          sinceUtc: 1767225600,
          skipped: { flashRuns: 3, ambitRuns: 0, ota: 0 },
        },
      },
      lastValidBattery: { capturedAt: "2026-01-01T02:00:00.000Z", batteryV: 3.8 },
    };
    const { useCase, getDevicePower } = setup(power);
    const result = await useCase.execute(
      "synthetic-id",
      from,
      to,
      "hour",
      "synthetic-user",
      "warehouse",
    );
    assertSuccess(result);
    const serialized = zDeviceMonitoring.parse(JSON.parse(JSON.stringify(result.value)));
    expect(serialized.power).toEqual(power);
    expect(serialized.uptimePercent).toBe(75);
    expect(serialized.battery).toEqual([{ bucketStart: from, averageBattery: 85 }]);
    expect(getDevicePower).toHaveBeenCalledWith(
      "synthetic-unit",
      ["readable-experiment"],
      from,
      to,
      expect.any(Number),
    );
  });

  it("retains unavailable power instead of manufacturing a healthy state", async () => {
    const { useCase } = setup({ latest: null, lastValidBattery: null });
    const result = await useCase.execute(
      "synthetic-id",
      from,
      to,
      "day",
      "synthetic-user",
      "warehouse",
    );
    assertSuccess(result);
    expect(result.value.power).toEqual({ latest: null, lastValidBattery: null });
  });

  it.each(["failure", "rejection"])(
    "logs a power-query %s and preserves monitoring",
    async (outcome) => {
      const { useCase, getDevicePower } = setup({ latest: null, lastValidBattery: null });
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const unavailable = AppError.internal("warehouse unavailable");
      if (outcome === "rejection") {
        getDevicePower.mockRejectedValue(unavailable);
      } else {
        getDevicePower.mockResolvedValue(failure(unavailable));
      }
      const result = await useCase.execute(
        "synthetic-id",
        from,
        to,
        "hour",
        "synthetic-user",
        "warehouse",
      );
      assertSuccess(result);
      expect(result.value.power).toBeUndefined();
      expect(result.value.uptimePercent).toBe(75);
      expect(result.value.battery).toEqual([{ bucketStart: from, averageBattery: 85 }]);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "getDeviceMonitoring",
          deviceId: "synthetic-id",
        }),
      );
      warn.mockRestore();
    },
  );

  it.each([
    { guardMs: 0, deviceMs: 0, claimsMs: 0, expectedMs: 40_000 },
    { guardMs: 0, deviceMs: 20_000, claimsMs: 0, expectedMs: 55_000 },
    { guardMs: 6_000, deviceMs: 0, claimsMs: 20_000, expectedMs: 55_000 },
  ])(
    "returns completed panels at $expectedMs ms when power is slow",
    async ({ guardMs, deviceMs, claimsMs, expectedMs }) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        const delayed = <T>(value: T, ms: number) =>
          new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
        const {
          useCase,
          findById,
          listReadableExperiments,
          getDevicePower,
          getDeviceSessions,
          device,
          sessions,
        } = setup({ latest: null, lastValidBattery: null });
        if (deviceMs > 0) findById.mockImplementation(() => delayed(device, deviceMs));
        if (claimsMs > 0) {
          listReadableExperiments.mockImplementation(() =>
            delayed(success(["readable-experiment"]), claimsMs),
          );
        }
        getDeviceSessions.mockImplementation(() => delayed(sessions, 25_000));
        getDevicePower.mockImplementation(() =>
          delayed(failure(AppError.internal("warehouse unavailable")), 40_000),
        );

        const startedAt = performance.now();
        await vi.advanceTimersByTimeAsync(guardMs);
        let answeredAt: number | undefined;
        const response = useCase
          .execute("synthetic-id", from, to, "hour", "synthetic-user", "warehouse", startedAt)
          .then((result) => {
            answeredAt = performance.now() - startedAt;
            return result;
          });

        await vi.advanceTimersByTimeAsync(deviceMs + claimsMs);
        expect(getDevicePower).toHaveBeenCalledExactlyOnceWith(
          "synthetic-unit",
          ["readable-experiment"],
          from,
          to,
          startedAt + 55_000,
        );
        await vi.advanceTimersByTimeAsync(70_000);

        const result = await response;
        assertSuccess(result);
        expect(answeredAt).toBe(expectedMs);
        expect(result.value.power).toBeUndefined();
        expect(result.value.uptimePercent).toBe(75);
        expect(result.value.battery).toEqual([{ bucketStart: from, averageBattery: 85 }]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("skips power once the warehouse claims arrive after the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const { useCase, getDevicePower, listReadableExperiments } = setup({
        latest: null,
        lastValidBattery: null,
      });
      listReadableExperiments.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(success(["readable-experiment"])), 56_000),
          ),
      );
      const response = useCase.execute(
        "synthetic-id",
        from,
        to,
        "hour",
        "synthetic-user",
        "warehouse",
      );

      await vi.advanceTimersByTimeAsync(56_000);

      const result = await response;
      assertSuccess(result);
      expect(result.value.power).toBeUndefined();
      expect(result.value.uptimePercent).toBe(75);
      expect(getDevicePower).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["mobile", "multispeq"] as const)(
    "does not query Ambyte telemetry for %s devices",
    async (deviceType) => {
      const { useCase, getDevicePower } = setup(
        { latest: null, lastValidBattery: null },
        deviceType,
      );
      const result = await useCase.execute(
        "synthetic-id",
        from,
        to,
        "hour",
        "synthetic-user",
        "warehouse",
      );
      assertSuccess(result);
      expect(result.value.power).toBeUndefined();
      expect(getDevicePower).not.toHaveBeenCalled();
    },
  );
});
