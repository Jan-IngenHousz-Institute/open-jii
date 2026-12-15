import { server } from "@/test/msw/server";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useUnlinkOrganizationRor } from "./useUnlinkOrganizationRor";

describe("useUnlinkOrganizationRor", () => {
  // The app's own provider, so its app-wide failure toast would show here too.
  it("shows only its own toast when the unlink fails", async () => {
    server.mount(contract.organizations.unlinkOrganizationRor, { status: 500 });
    const { result } = renderHook(() => useUnlinkOrganizationRor(), { wrapper: QueryProvider });

    await expect(result.current.mutateAsync({ id: "org-1" })).rejects.toThrow();

    expect(vi.mocked(toast).mock.calls).toEqual([
      [{ description: "organizations.ror.unlinkFailed", variant: "destructive" }],
    ]);
  });
});
