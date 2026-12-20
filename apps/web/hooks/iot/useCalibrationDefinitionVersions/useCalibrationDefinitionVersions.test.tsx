import { createCalibrationDefinitionVersionSummary } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionVersions } from "./useCalibrationDefinitionVersions";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationDefinitionVersions", () => {
  it("reads the released versions of a calibration", async () => {
    const spy = server.mount(contract.iot.listCalibrationDefinitionVersions, {
      body: [
        createCalibrationDefinitionVersionSummary({ definitionId: DEFINITION_ID, version: 2 }),
        createCalibrationDefinitionVersionSummary({ definitionId: DEFINITION_ID, version: 1 }),
      ],
    });

    const { result } = renderHook(() => useCalibrationDefinitionVersions(DEFINITION_ID));

    await waitFor(() => {
      expect(result.current.data?.map(({ version }) => version)).toEqual([2, 1]);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
  });
});
