import { useMyBenchInstrumentDeclarations } from "@/hooks/iot/useMyBenchInstrumentDeclarations/useMyBenchInstrumentDeclarations";
import { createBenchInstrumentDeclaration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useUpdateBenchInstrumentDeclaration } from "./useUpdateBenchInstrumentDeclaration";

function updateInput() {
  const { latestRevision } = createBenchInstrumentDeclaration();
  const {
    declarationId,
    revision: _revision,
    createdBy: _by,
    createdAt: _at,
    ...content
  } = latestRevision;
  return { declarationId, ...content };
}

describe("useUpdateBenchInstrumentDeclaration", () => {
  it("puts the whole declaration again under its id and hands the stored one back", async () => {
    const input = updateInput();
    const stored = createBenchInstrumentDeclaration({ id: input.declarationId });
    const spy = server.mount(contract.iot.updateBenchInstrumentDeclaration, { body: stored });
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useUpdateBenchInstrumentDeclaration({ onSuccess }));
    result.current.mutate(input);

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: stored.id }));
    });
    expect(spy.params.declarationId).toBe(input.declarationId);
    expect(spy.body).toMatchObject({ identityText: input.identityText });
  });

  // The bench resolves roles from this list, so the new revision must be in it at once.
  it("refetches the operator's declared instruments", async () => {
    const list = server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
    server.mount(contract.iot.updateBenchInstrumentDeclaration, {
      body: createBenchInstrumentDeclaration(),
    });

    const { result } = renderHook(() => ({
      list: useMyBenchInstrumentDeclarations(),
      update: useUpdateBenchInstrumentDeclaration(),
    }));

    await waitFor(() => {
      expect(result.current.list.data).toEqual([]);
    });
    const before = list.calls.length;

    result.current.update.mutate(updateInput());

    await waitFor(() => {
      expect(list.calls.length).toBeGreaterThan(before);
    });
  });
});
