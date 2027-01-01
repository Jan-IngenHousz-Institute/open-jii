import { notFound } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import OAuthConsentPage from "./page";

describe("OAuthConsentPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders not found for an unknown locale before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      OAuthConsentPage({
        params: Promise.resolve({ locale: "api" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(getContentfulClients).not.toHaveBeenCalled();
  });
});
