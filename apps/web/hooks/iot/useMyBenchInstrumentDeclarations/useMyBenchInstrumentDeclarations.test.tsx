import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useMyBenchInstrumentDeclarations } from "./useMyBenchInstrumentDeclarations";

describe("useMyBenchInstrumentDeclarations", () => {
  it("lists the operator's declared instruments in one read", async () => {
    const spy = server.mount(contract.iot.listMyBenchInstrumentDeclarations, {
      body: [createBenchInstrumentDeclaration(), createBenchInstrumentDeclaration()],
    });

    const { result } = renderHook(() => useMyBenchInstrumentDeclarations());

    await waitFor(() => {
      expect(result.current.data).toHaveLength(2);
    });
    expect(spy.calls).toHaveLength(1);
  });

  it("asks nothing while held back", async () => {
    const spy = server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });

    const { result } = renderHook(() => useMyBenchInstrumentDeclarations({ enabled: false }));

    await waitFor(() => {
      expect(result.current.fetchStatus).toBe("idle");
    });
    expect(spy.called).toBe(false);
  });
});
