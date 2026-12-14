import { server } from "@/test/msw/server";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useLinkOrganizationRor } from "./useLinkOrganizationRor";

function refusal(status: number, code: string) {
  return {
    status,
    body: { defined: false, code: "ERROR", status, message: "refused", data: { code } },
  };
}

const LINK = {
  id: "org-1",
  rorId: "04qw24q55",
  fill: [],
  shown: { type: null, location: null, website: null },
};

describe("useLinkOrganizationRor", () => {
  // The app's own provider, so its app-wide failure toast would show here too.
  it.each([
    [
      "ROR cannot be reached",
      refusal(503, "ROR_UNAVAILABLE"),
      [[{ description: "organizations.ror.linkUnreachable", variant: "destructive" }]],
    ],
    [
      "the link fails otherwise",
      { status: 500 },
      [[{ description: "organizations.ror.linkFailed", variant: "destructive" }]],
    ],
    [
      "the record has changed, which the dialog shows itself",
      refusal(409, "ROR_RECORD_CHANGED"),
      [],
    ],
  ])("shows only its own toast when %s", async (_, answer, toasts) => {
    server.mount(contract.organizations.linkOrganizationRor, answer);
    const { result } = renderHook(() => useLinkOrganizationRor(), { wrapper: QueryProvider });

    await expect(result.current.mutateAsync(LINK)).rejects.toThrow();

    expect(vi.mocked(toast).mock.calls).toEqual(toasts);
  });
});
