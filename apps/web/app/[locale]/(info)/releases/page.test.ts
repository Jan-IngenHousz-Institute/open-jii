import { notFound } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { getAllReleaseNotes } from "~/components/releases/fetch-public-release-notes";

import ReleasesPage, { generateMetadata } from "./page";

vi.mock("~/components/releases/fetch-public-release-notes", () => ({
  getAllReleaseNotes: vi.fn(),
}));

describe("releases metadata", () => {
  it("uses the exact locale-prefixed canonical and advertises only the default locale", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en-US" }),
    });

    expect(metadata.alternates).toEqual({
      canonical: "/en-US/releases",
      languages: { "en-US": "/en-US/releases" },
    });
  });
});

describe("releases page", () => {
  it("renders not found for an unknown locale before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(ReleasesPage({ params: Promise.resolve({ locale: "fr-FR" }) })).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404",
    );
    expect(getAllReleaseNotes).not.toHaveBeenCalled();
  });
});
