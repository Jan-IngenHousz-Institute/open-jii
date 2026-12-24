import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { useCalibrationOffer } from "./use-calibration-offer";

interface VersionQuery {
  definitionId: string;
  firmware?: string;
  firmwareUnreported?: string;
}

const mocks = vi.hoisted(() => ({
  definitions: vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(),
  version: vi.fn<(input: VersionQuery) => Promise<unknown>>(),
}));

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      listCalibrationDefinitions: {
        queryOptions: ({ input, ...options }: { input: Record<string, unknown> }) => ({
          ...options,
          queryKey: ["listCalibrationDefinitions", input],
          queryFn: () => mocks.definitions(input),
        }),
      },
      getCalibrationVersionForFirmware: {
        queryOptions: ({ input, ...options }: { input: VersionQuery }) => ({
          ...options,
          queryKey: ["getCalibrationVersionForFirmware", input],
          queryFn: () => mocks.version(input),
        }),
      },
    },
  },
}));

function definition(id: string, name: string): CalibrationDefinitionSummary {
  return {
    id,
    family: "minipar",
    name,
    description: null,
    version: 1,
    organizationId: null,
    visibility: "public",
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isDraft: false,
    releasedAt: "2026-12-01T00:00:00.000Z",
    releasedBy: "22222222-2222-4222-8222-222222222222",
    latestReleasedVersion: 1,
  };
}

function versionOf(
  definitionId: string,
  instruments: CalibrationDefinitionVersion["captureProcedure"]["instruments"],
): CalibrationDefinitionVersion {
  return {
    id: `${definitionId}-v1`,
    definitionId,
    version: 1,
    captureProcedure: { instruments, steps: [{ kind: "operator", prompt: "Ready" }] },
    script: "",
    outputSchema: { blocks: {} },
    minFirmwareVersion: "1.0.0",
    maxFirmwareVersion: null,
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}

const MANUAL = definition("manual", "MiniPAR PAR calibration, manual bench");
const AUTOMATED = definition("automated", "MiniPAR PAR calibration, automated bench");
const LATER = definition("later", "MiniPAR PAR calibration, firmware 2");

const VERSIONS = new Map([
  ["manual", versionOf("manual", [{ role: "dut" }])],
  ["automated", versionOf("automated", [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM" }])],
]);

function renderOffer(enabled = true, sensor: { firmware?: string } = { firmware: "1.4.0" }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useCalibrationOffer("minipar", sensor.firmware, enabled), { wrapper });
}

beforeEach(() => {
  mocks.definitions.mockReset();
  mocks.version.mockReset();
  mocks.definitions.mockResolvedValue([MANUAL, AUTOMATED, LATER]);
  mocks.version.mockImplementation(({ definitionId }) => {
    const version = VERSIONS.get(definitionId);
    if (version !== undefined) return Promise.resolve(version);
    return Promise.reject(
      Object.assign(
        new ORPCError("UNPROCESSABLE_CONTENT", {
          message: "Out of range",
          data: { code: "FIRMWARE_OUT_OF_RANGE", details: { firmwareVersion: "1.4.0" } },
        }),
        { status: 422 },
      ),
    );
  });
});

describe("useCalibrationOffer", () => {
  it("asks the server for the family's released calibrations, so a new release needs no app release", async () => {
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(mocks.definitions).toHaveBeenCalledWith({ family: "minipar", released: "true" });
  });

  it("asks each calibration for the version that fits the reported firmware", async () => {
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(mocks.version).toHaveBeenCalledWith({ definitionId: "manual", firmware: "1.4.0" });
    expect(mocks.version).toHaveBeenCalledWith({ definitionId: "automated", firmware: "1.4.0" });
  });

  it("says that the sensor named no firmware, so the version is one its run is accepted with", async () => {
    const { result } = renderOffer(true, {});

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(mocks.version).toHaveBeenCalledWith({
      definitionId: "manual",
      firmwareUnreported: "true",
    });
  });

  it("offers only what the sensor runs alone, and lists the refused one with its error", async () => {
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(result.current.offer.offered.map(({ definition: offered }) => offered.id)).toEqual([
      "manual",
    ]);
    expect(result.current.offer.refused.map(({ definition: refused }) => refused.id)).toEqual([
      "later",
    ]);
  });

  it("asks nothing while it is not wanted", () => {
    renderOffer(false);

    expect(mocks.definitions).not.toHaveBeenCalled();
    expect(mocks.version).not.toHaveBeenCalled();
  });
});
