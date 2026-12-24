import { createCalibrationDefinitionRun } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionRuns } from "./useCalibrationDefinitionRuns";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationDefinitionRuns", () => {
  it("lists a calibration's runs across devices", async () => {
    const spy = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: [createCalibrationDefinitionRun({ definitionId: DEFINITION_ID })],
    });

    const { result } = renderHook(() => useCalibrationDefinitionRuns(DEFINITION_ID));

    await waitFor(() => {
      expect(result.current.data).toHaveLength(1);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
  });

  it("surfaces a failure", async () => {
    server.mount(contract.iot.listCalibrationDefinitionRuns, { status: 500 });

    const { result } = renderHook(() => useCalibrationDefinitionRuns(DEFINITION_ID));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
