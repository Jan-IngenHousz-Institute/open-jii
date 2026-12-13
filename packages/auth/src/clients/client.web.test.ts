import type * as WebAuthn from "@simplewebauthn/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cancelPasskeyCeremony } from "./client.web.ts";

const { cancelCeremony } = vi.hoisted(() => ({ cancelCeremony: vi.fn() }));

vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof WebAuthn>()),
  WebAuthnAbortService: { cancelCeremony },
}));

describe("cancelPasskeyCeremony", () => {
  beforeEach(() => {
    cancelCeremony.mockClear();
  });

  it("aborts the active SimpleWebAuthn ceremony", () => {
    cancelPasskeyCeremony();

    expect(cancelCeremony).toHaveBeenCalledOnce();
  });
});
