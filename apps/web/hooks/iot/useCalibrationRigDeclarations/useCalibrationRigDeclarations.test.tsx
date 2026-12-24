import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationRigDeclarations } from "./useCalibrationRigDeclarations";

const DEFINITION_ID = "3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";

describe("useCalibrationRigDeclarations", () => {
  it("reads each revision the rig names through the calibration", async () => {
    const lamp = createBenchInstrumentDeclaration();
    const spy = server.mount(contract.iot.getCalibrationRigDeclaration, {
      body: { ...lamp.latestRevision, revision: 2, organizationId: lamp.organizationId },
    });

    const { result } = renderHook(() =>
      useCalibrationRigDeclarations(DEFINITION_ID, [{ id: lamp.id, revision: 2 }]),
    );

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => {
      expect(result.current.declarations).toHaveLength(1);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.declarations[0]).toMatchObject({ declarationId: lamp.id, revision: 2 });
    expect(spy.calls[0].params).toEqual({
      definitionId: DEFINITION_ID,
      declarationId: lamp.id,
      revision: "2",
    });
  });

  it("leaves out a revision the calibration refuses", async () => {
    const spy = server.mount(contract.iot.getCalibrationRigDeclaration, {
      status: 404,
      body: { message: "Bench instrument declaration not found" },
    });

    const refs = [{ id: crypto.randomUUID(), revision: 1 }];

    const { result } = renderHook(() => useCalibrationRigDeclarations(DEFINITION_ID, refs));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(spy.called).toBe(true);
    expect(result.current.declarations).toEqual([]);
  });

  it("asks nothing before the calibration is known", () => {
    const spy = server.mount(contract.iot.getCalibrationRigDeclaration, { body: {} });

    const refs = [{ id: crypto.randomUUID(), revision: 1 }];

    const { result } = renderHook(() => useCalibrationRigDeclarations(null, refs));

    expect(result.current).toEqual({ declarations: [], isLoading: false });
    expect(spy.called).toBe(false);
  });
});
