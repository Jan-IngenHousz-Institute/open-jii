import { createCalibrationDefinitionRunPage } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionRuns } from "./useCalibrationDefinitionRuns";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationDefinitionRuns", () => {
  it("asks for the page it is given, without test runs", async () => {
    const page = createCalibrationDefinitionRunPage();
    const spy = server.mount(contract.iot.listCalibrationDefinitionRuns, { body: page });

    const { result } = renderHook(() =>
      useCalibrationDefinitionRuns(DEFINITION_ID, { page: 3, showTestRuns: false }),
    );

    await waitFor(() => {
      expect(result.current.data).toEqual(page);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
    expect(spy.calls[0].query).toEqual({ page: "3" });
  });

  it("asks for test runs once they are shown", async () => {
    const spy = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: createCalibrationDefinitionRunPage(),
    });

    renderHook(() => useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: true }));

    await waitFor(() => {
      expect(spy.calls.at(0)?.query).toEqual({ page: "1", testRuns: "true" });
    });
  });

  it("keeps the page in hand while the next one loads", async () => {
    const first = createCalibrationDefinitionRunPage(undefined, { totalPages: 2 });
    const second = createCalibrationDefinitionRunPage(undefined, { page: 2, totalPages: 2 });
    server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: ({ query }: { query: Record<string, string> }) => (query.page === "2" ? second : first),
    });

    const { result, rerender } = renderHook(
      ({ page }) => useCalibrationDefinitionRuns(DEFINITION_ID, { page, showTestRuns: false }),
      { initialProps: { page: 1 } },
    );
    await waitFor(() => {
      expect(result.current.data).toEqual(first);
    });
    rerender({ page: 2 });

    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data).toEqual(first);
    await waitFor(() => {
      expect(result.current.data).toEqual(second);
    });
  });

  it("surfaces a failure", async () => {
    server.mount(contract.iot.listCalibrationDefinitionRuns, { status: 500 });

    const { result } = renderHook(() =>
      useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: false }),
    );

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
