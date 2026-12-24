import { createCalibrationDefinitionRunChart } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionRunChart } from "./useCalibrationDefinitionRunChart";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationDefinitionRunChart", () => {
  it.each([
    { showTestRuns: false, query: {} },
    { showTestRuns: true, query: { testRuns: "true" } },
  ])("reads the points with test runs shown: $showTestRuns", async ({ showTestRuns, query }) => {
    const chart = createCalibrationDefinitionRunChart();
    const spy = server.mount(contract.iot.getCalibrationDefinitionRunChart, { body: chart });

    const { result } = renderHook(() =>
      useCalibrationDefinitionRunChart(DEFINITION_ID, { showTestRuns }),
    );

    await waitFor(() => {
      expect(result.current.data).toEqual(chart);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
    expect(spy.calls[0].query).toEqual(query);
  });
});
