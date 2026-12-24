import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CalibrationDefinitionSummary,
  CalibrationFit,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { useCalibrationOffer } from "./use-calibration-offer";

const mocks = vi.hoisted(() => ({
  definitions: vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(),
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
    },
  },
}));

function definition(id: string, fit: CalibrationFit): CalibrationDefinitionSummary {
  return {
    id,
    family: "minipar",
    name: `MiniPAR PAR calibration, ${id}`,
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
    fit,
  };
}

const MANUAL = definition("manual", {
  fits: true,
  version: 1,
  instruments: [{ role: "dut" }],
  writesDeviceName: false,
});
const AUTOMATED = definition("automated", {
  fits: true,
  version: 1,
  instruments: [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM" }],
  writesDeviceName: false,
});
const LATER = definition("later", {
  fits: false,
  reason: {
    code: "FIRMWARE_OUT_OF_RANGE",
    details: { firmwareVersion: "1.4.0", ranges: [] },
  },
});

function renderOffer(enabled = true, sensor: { firmware?: string } = { firmware: "1.4.0" }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useCalibrationOffer("minipar", sensor.firmware, enabled), { wrapper });
}

beforeEach(() => {
  mocks.definitions.mockReset().mockResolvedValue([MANUAL, AUTOMATED, LATER]);
});

describe("useCalibrationOffer", () => {
  it("asks once for the family's released calibrations and the version the firmware runs", async () => {
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(mocks.definitions.mock.calls).toEqual([
      [{ family: "minipar", released: "true", firmware: "1.4.0" }],
    ]);
  });

  it("says that the sensor named no firmware", async () => {
    const { result } = renderOffer(true, {});

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(mocks.definitions).toHaveBeenCalledWith({
      family: "minipar",
      released: "true",
      firmwareUnreported: "true",
    });
  });

  it("offers only what the sensor runs alone, and lists the refused one", async () => {
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.offer.isSettled).toBe(true));
    expect(result.current.offer).toMatchObject({
      offered: [{ definition: { id: "manual" }, version: 1 }],
      refused: [{ definition: { id: "later" }, reason: { code: "FIRMWARE_OUT_OF_RANGE" } }],
      benchOnly: [{ id: "automated" }],
    });
  });

  it("passes on why the list could not be read", async () => {
    const failure = new TypeError("Network request failed");
    mocks.definitions.mockRejectedValue(failure);
    const { result } = renderOffer();

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.offer.isSettled).toBe(false);
  });

  it("asks nothing while it is not wanted", () => {
    renderOffer(false);

    expect(mocks.definitions).not.toHaveBeenCalled();
  });
});
