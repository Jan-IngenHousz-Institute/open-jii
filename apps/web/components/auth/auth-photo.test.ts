import { heroFixture, sectionsFixture } from "@/test/public-home-fixtures";
import { draftMode } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import { loadAuthLook } from "./auth-photo";

const published = vi.fn();
const drafts = vi.fn();
const publishedHome = vi.fn();
const launched = {
  pageHomeHeroCollection: { items: [heroFixture] },
  pageHomeFeaturesCollection: { items: [sectionsFixture] },
};
const notLaunched = {
  pageHomeHeroCollection: { items: [] },
  pageHomeFeaturesCollection: { items: [] },
};
const photo = (name: string, width = 6000) => ({
  url: `https://images.ctfassets.net/space/${name}.jpg`,
  width,
  height: 4000,
});
const answer = (...items: unknown[]) => ({
  landingMetadataCollection: { items: [{ loginPhotosCollection: { items } }] },
});
const barley = "https://images.ctfassets.net/space/barley.jpg?w=4000";

beforeEach(() => {
  published.mockReset().mockResolvedValue(answer(photo("barley"), photo("team", 1200)));
  drafts.mockReset().mockResolvedValue(answer(photo("draft")));
  publishedHome.mockReset().mockResolvedValue(launched);
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { loginPhotos: published, publicHome: publishedHome },
    previewClient: { loginPhotos: drafts, publicHome: () => Promise.resolve(launched) },
  } as never);
});

afterEach(() => vi.restoreAllMocks());

describe("loadAuthLook", () => {
  it("picks one of the editors' photos and asks for a large one resized", async () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.99);
    expect((await loadAuthLook("en-US")).photo).toBe(barley);
    expect((await loadAuthLook("en-US")).photo).toBe("https://images.ctfassets.net/space/team.jpg");
  });

  it("leaves out a photo nobody published", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    published.mockResolvedValue(answer(null, { url: null }, photo("barley")));
    expect((await loadAuthLook("en-US")).photo).toBe(barley);
  });

  it("shows drafts in draft mode, also before the launch", async () => {
    publishedHome.mockResolvedValue(notLaunched);
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    expect((await loadAuthLook("en-US")).photo).toContain("/draft.jpg");
  });

  it.each([
    ["before the launch", () => publishedHome.mockResolvedValue(notLaunched)],
    [
      "while nobody can tell whether it launched",
      () => publishedHome.mockRejectedValue(new Error("Contentful 500")),
    ],
  ])("keeps the bundled photos %s", async (_when, arrange) => {
    arrange();
    const picked = (await loadAuthLook("not-launched")).photo;
    expect(JSON.stringify(picked)).toContain("login-background-");
    expect(published).not.toHaveBeenCalled();
  });

  it.each([
    ["none are chosen", () => published.mockResolvedValue(answer())],
    [
      "there is no entry",
      () => published.mockResolvedValue({ landingMetadataCollection: { items: [] } }),
    ],
    ["Contentful cannot be read", () => published.mockRejectedValue(new Error("Contentful 500"))],
  ])("falls back to the bundled photos when %s", async (_when, arrange) => {
    arrange();
    const picked = (await loadAuthLook("en-US")).photo;
    expect(JSON.stringify(picked)).toContain("login-background-");
  });

  describe("while Contentful does not answer", () => {
    const never = () => new Promise<never>(() => undefined);
    const lookInTime = async (locale = "en-US") => {
      const look = loadAuthLook(locale);
      await vi.advanceTimersByTimeAsync(2000);
      return look;
    };

    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("shows the look from before the launch with a bundled photo", async () => {
      publishedHome.mockImplementation(never);
      const { isLaunched, photo } = await lookInTime("never-seen");
      expect(isLaunched).toBe(false);
      expect(JSON.stringify(photo)).toContain("login-background-");
    });

    it("keeps the public look on a server that has seen it", async () => {
      await loadAuthLook("seen");
      publishedHome.mockImplementation(never);
      expect((await lookInTime("seen")).isLaunched).toBe(true);
    });

    it("keeps the public look when only the photos are missing", async () => {
      published.mockImplementation(never);
      const { isLaunched, photo } = await lookInTime();
      expect(isLaunched).toBe(true);
      expect(JSON.stringify(photo)).toContain("login-background-");
    });
  });
});
