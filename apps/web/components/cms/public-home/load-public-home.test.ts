import { heroFixture, sectionsFixture } from "@/test/public-home-fixtures";
import { draftMode } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import { loadLivePages } from "../live-pages";
import { loadPublicHome, readPublicHome } from "./load-public-home";

const publicHome = vi.fn();
const launched = {
  pageHomeHeroCollection: { items: [heroFixture] },
  pageHomeFeaturesCollection: { items: [sectionsFixture] },
};

const notLaunched = {
  pageHomeHeroCollection: { items: [] },
  pageHomeFeaturesCollection: { items: [] },
};
const never = () => new Promise<never>(() => undefined);

/** The answer, once every limit on the way to it has passed. */
async function inTime<T>(answer: Promise<T>) {
  await vi.advanceTimersByTimeAsync(4000);
  return answer;
}

beforeEach(() => {
  vi.useFakeTimers();
  publicHome.mockReset();
  vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
  vi.mocked(getContentfulClients).mockResolvedValue({
    client: { publicHome },
    previewClient: { publicHome: () => Promise.resolve(launched) },
  } as never);
});

afterEach(() => void vi.useRealTimers());

describe("while Contentful does not answer", () => {
  // Each test has a locale of its own, because the last answer stays in memory.
  it.each([
    ["the home page", loadPublicHome, null],
    ["the pages to link to", loadLivePages, []],
  ])("says not live after two seconds when nothing is known: %s", async (_name, load, notLive) => {
    publicHome.mockImplementation(never);
    const answer = vi.fn();
    void load("never-seen").then(answer);
    await vi.advanceTimersByTimeAsync(2000);
    expect(answer).toHaveBeenCalledWith(notLive);
  });

  it.each([
    ["is slow", never],
    ["fails", () => Promise.reject(new Error("Contentful 500"))],
  ])("keeps the last published home page when it %s", async (_how, answer) => {
    publicHome.mockResolvedValue(launched);
    await loadPublicHome("live");
    publicHome.mockImplementation(answer);
    expect((await inTime(loadPublicHome("live")))?.hero).toBe(heroFixture);
  });

  it("forgets the home page once editors took it offline", async () => {
    publicHome.mockResolvedValue(launched);
    await loadPublicHome("offline");
    publicHome.mockResolvedValue(notLaunched);
    expect(await loadPublicHome("offline")).toBeNull();
    publicHome.mockImplementation(never);
    expect(await inTime(loadPublicHome("offline"))).toBeNull();
  });

  it("does not take a draft for the published page", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: true } as never);
    expect((await loadPublicHome("draft"))?.hero).toBe(heroFixture);
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
    publicHome.mockImplementation(never);
    expect(await inTime(loadPublicHome("draft"))).toBeNull();
  });

  it("leaves a page of the new site to wait", async () => {
    publicHome.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(launched), 5000)));
    const home = readPublicHome("waits");
    await vi.advanceTimersByTimeAsync(5000);
    expect((await home)?.hero).toBe(heroFixture);
  });
});
