import { describe, expect, it } from "vitest";

import {
  assertMediaBudget,
  assertRecordingWorkspace,
  chapterVtt,
  publicMediaDirectory,
} from "./media.ts";

describe("local walkthrough publication", () => {
  it("refuses environment files before building or creating a database", () => {
    expect(() => assertRecordingWorkspace([".env.example", "package.json"])).not.toThrow();
    for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
      expect(() => assertRecordingWorkspace([file])).toThrow(/environment files/);
    }
  });
  it("keeps published media under the same-origin docs directory", () => {
    expect(publicMediaDirectory).toBe("public/media/walkthrough");
  });
  it("rejects oversized or out-of-range recordings before publication", () => {
    expect(() => assertMediaBudget([1_000_000, 2_000_000], 112)).not.toThrow();
    expect(() => assertMediaBudget([4 * 1024 * 1024 + 1, 1], 112)).toThrow(/size/);
    expect(() => assertMediaBudget([1, 1], 89)).toThrow(/90 to 150/);
    expect(() => assertMediaBudget([1, 1], 151)).toThrow(/90 to 150/);
  });
  it("uses actual chapter boundaries with WebVTT timestamps", () => {
    expect(
      chapterVtt(
        [
          { title: "Browse", seconds: 0 },
          { title: "Request", seconds: 16.25 },
        ],
        32.5,
      ),
    ).toBe(
      "WEBVTT\n\n1\n00:00:00.000 --> 00:00:16.250\nBrowse\n\n2\n00:00:16.250 --> 00:00:32.500\nRequest\n",
    );
  });
  it("rejects unordered or truncated chapter timelines", () => {
    expect(() =>
      chapterVtt(
        [
          { title: "Browse", seconds: 0 },
          { title: "Return", seconds: 0 },
        ],
        120,
      ),
    ).toThrow();
    expect(() => chapterVtt([{ title: "Browse", seconds: 1 }], 120)).toThrow();
    expect(() =>
      chapterVtt(
        [
          { title: "Browse", seconds: 0 },
          { title: "Return", seconds: 121 },
        ],
        120,
      ),
    ).toThrow();
  });
});
