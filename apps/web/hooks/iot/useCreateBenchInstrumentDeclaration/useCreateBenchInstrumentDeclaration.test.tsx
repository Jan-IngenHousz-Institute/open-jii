import { useMyBenchInstrumentDeclarations } from "@/hooks/iot/useMyBenchInstrumentDeclarations/useMyBenchInstrumentDeclarations";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useCreateBenchInstrumentDeclaration } from "./useCreateBenchInstrumentDeclaration";

function declarationBody() {
  const { latestRevision } = createBenchInstrumentDeclaration();
  const {
    declarationId: _id,
    revision: _revision,
    createdBy: _by,
    createdAt: _at,
    ...content
  } = latestRevision;
  return content;
}

describe("useCreateBenchInstrumentDeclaration", () => {
  it("hands the stored declaration to the caller", async () => {
    const declaration = createBenchInstrumentDeclaration();
    server.mount(contract.iot.createBenchInstrumentDeclaration, { status: 201, body: declaration });
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useCreateBenchInstrumentDeclaration({ onSuccess }));
    result.current.mutate(declarationBody());

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: declaration.id }));
    });
  });

  // The bench resolves roles from this list, so a new declaration must be in it at once.
  it("refetches the operator's declared instruments", async () => {
    const list = server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
    server.mount(contract.iot.createBenchInstrumentDeclaration, {
      status: 201,
      body: createBenchInstrumentDeclaration(),
    });

    const { result } = renderHook(() => ({
      list: useMyBenchInstrumentDeclarations(),
      create: useCreateBenchInstrumentDeclaration(),
    }));

    await waitFor(() => {
      expect(result.current.list.data).toEqual([]);
    });
    const before = list.calls.length;

    result.current.create.mutate(declarationBody());

    await waitFor(() => {
      expect(list.calls.length).toBeGreaterThan(before);
    });
  });
});
