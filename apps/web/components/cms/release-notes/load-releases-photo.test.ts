import { afterEach, describe, expect, it, vi } from "vitest";
import { getContentfulClients } from "~/lib/contentful";

import { loadReleasesPhoto } from "./load-releases-photo";

const releasesPhoto = vi.fn();
const entry = { releasesPhotoAlt: "A field" };

describe("the photo of the releases page", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the page up for two seconds at most, then comes from the last answer", async () => {
    vi.useFakeTimers();
    vi.mocked(getContentfulClients).mockResolvedValue({ client: { releasesPhoto } } as never);
    const load = async () => {
      const photo = loadReleasesPhoto("en-US", false);
      await vi.advanceTimersByTimeAsync(2000);
      return photo;
    };

    releasesPhoto.mockReturnValue(new Promise(() => undefined));
    await expect(load()).resolves.toBeNull();
    releasesPhoto.mockResolvedValue({ landingMetadataCollection: { items: [entry] } });
    await expect(load()).resolves.toEqual(entry);
    releasesPhoto.mockRejectedValue(new Error("Contentful is down"));
    await expect(load()).resolves.toEqual(entry);
  });
});
