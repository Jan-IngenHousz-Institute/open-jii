import { createCalibrationDefinition } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import { useCreateCalibrationDraft } from "./useCreateCalibrationDraft";

const DEFINITION_ID = "11111111-1111-4111-8111-111111111111";

describe("useCreateCalibrationDraft", () => {
  it("opens the next version as a draft", async () => {
    const spy = server.mount(contract.iot.createCalibrationDraft, {
      body: createCalibrationDefinition({ id: DEFINITION_ID, version: 2 }),
    });

    const { result } = renderHook(() => useCreateCalibrationDraft());

    act(() => {
      result.current.mutate({ definitionId: DEFINITION_ID });
    });

    await waitFor(() => {
      expect(result.current.data?.version).toBe(2);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
  });

  it("surfaces a refusal", async () => {
    server.mount(contract.iot.createCalibrationDraft, { status: 403 });

    const { result } = renderHook(() => useCreateCalibrationDraft());

    act(() => {
      result.current.mutate({ definitionId: DEFINITION_ID });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
