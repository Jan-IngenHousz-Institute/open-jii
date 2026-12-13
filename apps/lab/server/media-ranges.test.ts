import { expect, it } from "vitest";

import { applyMediaRange } from "./media-ranges.ts";

function mediaResponse() {
  return new Response("0123456789", {
    headers: {
      "content-type": "video/mp4",
      "content-length": "10",
      etag: '"demo"',
      "last-modified": "Wed, 11 Nov 2026 12:00:00 GMT",
      "cache-control": "no-store",
    },
  });
}
function request(range?: string, options: RequestInit = {}) {
  return new Request("http://localhost/media/demo.mp4", {
    ...options,
    headers: { ...(range ? { range } : {}), ...options.headers },
  });
}
it.each([
  ["bytes=0-1", "01", "bytes 0-1/10"],
  ["bytes=7-", "789", "bytes 7-9/10"],
  ["bytes=-3", "789", "bytes 7-9/10"],
  ["bytes=8-99", "89", "bytes 8-9/10"],
  ["bytes=-999999999999999999999", "0123456789", "bytes 0-9/10"],
])("serves a single media range %s", async (range, body, contentRange) => {
  const response = await applyMediaRange(mediaResponse(), request(range));
  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toBe(contentRange);
  expect(response.headers.get("accept-ranges")).toBe("bytes");
  expect(response.headers.get("content-length")).toBe(String(body.length));
  expect(response.headers.get("content-type")).toBe("video/mp4");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe(body);
});
it.each(["bytes=10-", "bytes=-0", "bytes=999999999999999999999-", "bytes=5-2"])(
  "rejects unsatisfiable range %s",
  async (range) => {
    const response = await applyMediaRange(mediaResponse(), request(range));
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
    expect(response.headers.get("content-length")).toBe("0");
    expect(await response.text()).toBe("");
  },
);
it.each([undefined, "items=0-1", "bytes=wat", "bytes=0-1,4-5"])(
  "ignores unsupported ranges %s",
  async (range) => {
    const response = await applyMediaRange(mediaResponse(), request(range));
    expect(response.status).toBe(200);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(await response.text()).toBe("0123456789");
  },
);
it("ignores Range on HEAD and advertises range support", async () => {
  const response = await applyMediaRange(mediaResponse(), request("bytes=0-1", { method: "HEAD" }));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-length")).toBe("10");
  expect(response.headers.get("accept-ranges")).toBe("bytes");
});
it.each([
  ['"demo"', 206],
  ['"old"', 200],
  ['W/"demo"', 200],
  ["Wed, 11 Nov 2026 12:00:00 GMT", 206],
  ["Tue, 10 Nov 2026 12:00:00 GMT", 200],
])("honors If-Range %s", async (ifRange, status) => {
  const response = await applyMediaRange(
    mediaResponse(),
    request("bytes=0-1", { headers: { "if-range": ifRange } }),
  );
  expect(response.status).toBe(status);
  await response.body?.cancel();
});
it("leaves non-media paths and failed responses alone", async () => {
  const response = mediaResponse();
  expect(
    await applyMediaRange(
      response,
      new Request("http://localhost/login", {
        headers: { range: "bytes=0-1" },
      }),
    ),
  ).toBe(response);
  expect(response.headers.has("accept-ranges")).toBe(false);
  const missing = new Response("missing", { status: 404 });
  expect(await applyMediaRange(missing, request("bytes=0-1"))).toBe(missing);
});
it("slices a chunked source and cancels after the requested end", async () => {
  let cancelled = false;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("012"));
        controller.enqueue(new TextEncoder().encode("3456"));
        controller.enqueue(new TextEncoder().encode("789"));
      },
      cancel() {
        cancelled = true;
      },
    }),
    { headers: { "content-length": "10" } },
  );
  const ranged = await applyMediaRange(response, request("bytes=2-4"));
  expect(await ranged.text()).toBe("234");
  expect(cancelled).toBe(true);
});
