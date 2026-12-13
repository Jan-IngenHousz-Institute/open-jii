/** Nitro's static handler sends whole files; its response hook cannot replace a body. */
export async function applyMediaRange(response: Response, request: Request) {
  if (
    !new URL(request.url).pathname.startsWith("/media/") ||
    !["GET", "HEAD"].includes(request.method) ||
    response.status !== 200 ||
    response.headers.has("set-cookie") ||
    response.headers.has("content-encoding")
  )
    return response;
  const size = Number(response.headers.get("content-length"));
  if (!Number.isSafeInteger(size) || size <= 0) return response;
  response.headers.set("Accept-Ranges", "bytes");
  const range = request.headers.get("range");
  if (request.method !== "GET" || !range || !response.body) return response;
  const ifRange = request.headers.get("if-range");
  if (ifRange) {
    const modified = response.headers.get("last-modified");
    const matches = ifRange.startsWith('"')
      ? ifRange === response.headers.get("etag")
      : !ifRange.startsWith("W/") &&
        modified !== null &&
        Number.isFinite(Date.parse(ifRange)) &&
        Date.parse(modified) <= Date.parse(ifRange);
    if (!matches) return response;
  }
  // Unsupported units, malformed syntax and multiple ranges are ignored.
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match || (!match[1] && !match[2])) return response;
  const total = BigInt(size);
  const suffix = match[1] === "";
  let start = suffix ? total - BigInt(match[2]) : BigInt(match[1]);
  if (start < 0n) start = 0n;
  const requestedEnd = suffix || match[2] === "" ? total - 1n : BigInt(match[2]);
  const end = requestedEnd < total ? requestedEnd : total - 1n;
  const headers = new Headers(response.headers);
  if (start >= total || end < start) {
    await response.body.cancel();
    headers.set("Content-Range", `bytes */${size}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1n));
  const reader = response.body.getReader();
  let offset = 0;
  const first = Number(start);
  const last = Number(end);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          const chunkStart = offset;
          offset += value.byteLength;
          if (offset <= first) continue;
          controller.enqueue(
            value.subarray(
              Math.max(0, first - chunkStart),
              Math.min(value.byteLength, last - chunkStart + 1),
            ),
          );
          if (offset > last) {
            controller.close();
            await reader.cancel();
          }
          return;
        }
      } catch (error) {
        controller.error(error);
        await reader.cancel().catch(() => {});
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: 206, headers });
}
