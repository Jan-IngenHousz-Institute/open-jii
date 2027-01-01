import { createReleaseNote } from "@/test/factories";
import { notFound } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAllReleaseNotes,
  getReleaseNoteBySlug,
} from "~/components/releases/fetch-public-release-notes";

import ReleaseDetailPage, { generateMetadata, generateStaticParams } from "./page";

vi.mock("~/components/releases/fetch-public-release-notes", () => ({
  getAllReleaseNotes: vi.fn(),
  getReleaseNoteBySlug: vi.fn(),
}));

describe("release detail metadata", () => {
  beforeEach(() => {
    vi.mocked(getReleaseNoteBySlug).mockResolvedValue({
      slug: "summer-update",
      title: "Summer update",
      summary: "Release summary",
    } as never);
  });

  it("uses the exact locale-prefixed canonical and advertises only the default locale", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en-US", slug: "summer-update" }),
    });

    expect(metadata.alternates).toEqual({
      canonical: "/en-US/releases/summer-update",
      languages: { "en-US": "/en-US/releases/summer-update" },
    });
  });

  it("answers an unknown locale with not found before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      generateMetadata({ params: Promise.resolve({ locale: "fr-FR", slug: "summer-update" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(getReleaseNoteBySlug).not.toHaveBeenCalled();
  });
});

describe("release detail page", () => {
  it("renders not found for an unknown locale before asking Contentful", async () => {
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });

    await expect(
      ReleaseDetailPage({ params: Promise.resolve({ locale: "fr-FR", slug: "summer-update" }) }),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(getReleaseNoteBySlug).not.toHaveBeenCalled();
  });
});

describe("release detail prerendering", () => {
  it("builds every published note ahead in the locale its layout builds", async () => {
    vi.mocked(getAllReleaseNotes).mockResolvedValue([
      createReleaseNote({ sys: { id: "1" }, slug: "summer-update" }),
      createReleaseNote({ sys: { id: "2" }, slug: null }),
    ]);

    const params = await generateStaticParams({ params: { locale: "en-US" } });

    expect(getAllReleaseNotes).toHaveBeenCalledWith("en-US", false);
    expect(params).toEqual([{ slug: "summer-update" }]);
  });

  it("builds no note ahead when the layout built no locale", async () => {
    vi.mocked(getAllReleaseNotes).mockClear();

    await expect(generateStaticParams({ params: {} })).resolves.toEqual([]);
    expect(getAllReleaseNotes).not.toHaveBeenCalled();
  });

  it("builds no note ahead for an unknown locale", async () => {
    vi.mocked(getAllReleaseNotes).mockClear();

    await expect(generateStaticParams({ params: { locale: "api" } })).resolves.toEqual([]);
    expect(getAllReleaseNotes).not.toHaveBeenCalled();
  });
});
