import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

import { assertMediaBudget, chapterMarkdown, chapterVtt, publicMediaDirectory } from "./media.ts";

it("ships both verified encodes, a synchronized chapter list and public checksums", async () => {
  const manifest = JSON.parse(await readFile(join(publicMediaDirectory, "manifest.json"), "utf8"));
  expect(manifest.synthetic).toBe(true);
  expect(manifest.telemetry).toBe("Simulated history; live sync disabled");
  expect(manifest.viewport).toEqual({ width: 1280, height: 800 });
  expect(manifest.files.map((file: { name: string }) => file.name)).toEqual([
    "equipment-local-walkthrough.mp4",
    "equipment-local-walkthrough.webm",
  ]);
  const sizes: number[] = [];
  for (const file of manifest.files) {
    const bytes = await readFile(join(publicMediaDirectory, file.name));
    sizes.push((await stat(join(publicMediaDirectory, file.name))).size);
    expect(bytes.length).toBe(file.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256);
  }
  expect(() => assertMediaBudget(sizes, manifest.duration)).not.toThrow();
  expect(manifest.chapters.map((chapter: { title: string }) => chapter.title)).toEqual([
    "Browse and find an asset",
    "Request an instrument",
    "Administrator approval",
    "Collect and record custody",
    "Return the instrument",
    "Admin sync and discovered equipment",
    "Account and privacy controls",
  ]);
  expect(await readFile(join(publicMediaDirectory, "chapters.vtt"), "utf8")).toBe(
    chapterVtt(manifest.chapters, manifest.duration),
  );
  const guide = await readFile("content/guide/user-guide.md", "utf8");
  expect(guide).toContain(chapterMarkdown(manifest.chapters));
  for (const file of manifest.files) expect(guide).toContain(`/media/walkthrough/${file.name}`);
});
