import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { createCalibrationDefinitionDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useAskCalibrationDefinition } from "./useAskCalibrationDefinition";

const DRAFT = createCalibrationDefinitionDetail({ isDraft: true });

function useBoth() {
  return { held: useCalibrationDefinition(DRAFT.id), ask: useAskCalibrationDefinition() };
}

describe("useAskCalibrationDefinition", () => {
  it("answers with the calibration as the server has it now, and gives the page that answer", async () => {
    server.mount(contract.iot.getCalibrationDefinition, { body: DRAFT });
    const { result } = renderHook(useBoth);
    await waitFor(() => {
      expect(result.current.held.data?.isDraft).toBe(true);
    });

    server.mount(contract.iot.getCalibrationDefinition, { body: { ...DRAFT, isDraft: false } });
    const answer = await act(() => result.current.ask(DRAFT.id));

    expect(answer.isDraft).toBe(false);
    await waitFor(() => {
      expect(result.current.held.data?.isDraft).toBe(false);
    });
  });

  it("fails at once when the server does not answer, and leaves the page its copy", async () => {
    server.mount(contract.iot.getCalibrationDefinition, { body: DRAFT });
    const { result } = renderHook(useBoth);
    await waitFor(() => {
      expect(result.current.held.data?.isDraft).toBe(true);
    });

    const spy = server.mount(contract.iot.getCalibrationDefinition, { status: 503 });
    await act(async () => {
      await expect(result.current.ask(DRAFT.id)).rejects.toThrow();
    });

    expect(spy.callCount).toBe(1);
    expect(result.current.held.isError).toBe(false);
    expect(result.current.held.data?.isDraft).toBe(true);
  });
});
