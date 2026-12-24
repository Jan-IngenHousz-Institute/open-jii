import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useBenchInstrumentDeclarations } from "./useBenchInstrumentDeclarations";

const ORGANIZATION_ID = "0b6c5e2a-4c1f-4b8e-9d3a-2f1e0c9b8a7d";

describe("useBenchInstrumentDeclarations", () => {
  it("lists one organization's declared instruments", async () => {
    const spy = server.mount(contract.iot.listBenchInstrumentDeclarations, {
      body: [createBenchInstrumentDeclaration({ organizationId: ORGANIZATION_ID })],
    });

    const { result } = renderHook(() => useBenchInstrumentDeclarations(ORGANIZATION_ID));

    await waitFor(() => {
      expect(result.current.data).toHaveLength(1);
    });
    expect(spy.calls[0].query).toEqual({ organizationId: ORGANIZATION_ID });
  });

  it("asks nothing for a calibration without an organization, or while held back", async () => {
    const spy = server.mount(contract.iot.listBenchInstrumentDeclarations, { body: [] });

    const withoutOrganization = renderHook(() => useBenchInstrumentDeclarations(null));
    const heldBack = renderHook(() =>
      useBenchInstrumentDeclarations(ORGANIZATION_ID, { enabled: false }),
    );

    await waitFor(() => {
      expect(withoutOrganization.result.current.fetchStatus).toBe("idle");
      expect(heldBack.result.current.fetchStatus).toBe("idle");
    });
    expect(spy.called).toBe(false);
  });
});
