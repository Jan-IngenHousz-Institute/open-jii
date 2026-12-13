import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe.skipIf(!process.env.BUILT_SERVER_ORIGIN)("built media ranges", () => {
  it.each(["mp4", "webm"])("serves exact %s byte ranges through Nitro", async (extension) => {
    const path = `/media/walkthrough/equipment-local-walkthrough.${extension}`;
    const bytes = await readFile(`public${path}`);
    const url = new URL(path, process.env.BUILT_SERVER_ORIGIN);
    const head = await fetch(url, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("accept-ranges")).toBe("bytes");
    expect(head.headers.get("content-length")).toBe(String(bytes.length));
    for (const [range, start, end] of [
      ["bytes=0-1", 0, 1],
      ["bytes=100-199", 100, 199],
      ["bytes=-64", bytes.length - 64, bytes.length - 1],
      [`bytes=${bytes.length - 10}-`, bytes.length - 10, bytes.length - 1],
    ] as const) {
      const response = await fetch(url, { headers: { range } });
      expect(response.status).toBe(206);
      expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end}/${bytes.length}`);
      expect(response.headers.get("content-length")).toBe(String(end - start + 1));
      expect(response.headers.get("content-type")).toBe(`video/${extension}`);
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes.subarray(start, end + 1));
    }
    const unsatisfiable = await fetch(url, {
      headers: { range: `bytes=${bytes.length}-` },
    });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get("content-range")).toBe(`bytes */${bytes.length}`);
    expect(await unsatisfiable.text()).toBe("");
  });
});
