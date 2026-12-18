import { notFound } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import OAuthConsentPage from "./page";

describe("OAuthConsentPage", () => {
  it("renders not found for an unknown locale", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      OAuthConsentPage({
        params: Promise.resolve({ locale: "api" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });
});
