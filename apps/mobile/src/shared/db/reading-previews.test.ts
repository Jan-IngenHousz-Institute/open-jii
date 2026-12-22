import { beforeEach, describe, expect, it, vi } from "vitest";

import { getReadingPreview, pruneReadingPreviews, saveReadingPreview } from "./reading-previews";

const ids = vi.hoisted(() => ({ onPhone: [] as string[] }));
vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurementIds: () => Promise.resolve(ids.onPhone),
}));

const PREVIEW = { value: { name: "Phi2", value: "0.68" } };

beforeEach(async () => {
  ids.onPhone = [];
  await pruneReadingPreviews();
});

describe("reading previews", () => {
  it("returns what was saved, and null for a reading without one", async () => {
    await saveReadingPreview("a", PREVIEW);
    expect(await getReadingPreview("a")).toEqual(PREVIEW);
    expect(await getReadingPreview("b")).toBeNull();
  });

  it("drops the previews of deleted readings and keeps the others", async () => {
    await saveReadingPreview("kept", PREVIEW);
    await saveReadingPreview("deleted", PREVIEW);
    ids.onPhone = ["kept"];

    await pruneReadingPreviews();

    expect(await getReadingPreview("kept")).toEqual(PREVIEW);
    expect(await getReadingPreview("deleted")).toBeNull();
  });
});
