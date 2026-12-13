const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_AUTH_BYTES = 64 * 1024;
// A rejected unread body cannot leave its HTTP/1 connection reusable. Nitro's
// FastRequest cancellation otherwise races the next request on that socket.

/** Bound actual bytes, including chunked requests, before Start parses JSON. */
export async function boundedRequest(request: Request): Promise<Request | Response> {
  if (!request.body) return request;
  const limit = new URL(request.url).pathname.startsWith("/api/auth/")
    ? MAX_AUTH_BYTES
    : MAX_BODY_BYTES;
  if (Number(request.headers.get("content-length")) > limit) {
    void request.body.cancel().catch(() => {});
    return new Response("Request body too large", {
      status: 413,
      headers: { Connection: "close" },
    });
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("body timeout")), 10000);
  });
  try {
    for (;;) {
      const { value, done } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        return new Response("Request body too large", {
          status: 413,
          headers: { Connection: "close" },
        });
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // Nitro supplies an H3 FastRequest implementing the Fetch interface, not
    // an Undici Request instance. Rebuild explicitly rather than coercing it
    // to a URL via new Request(request, ...).
    return new Request(request.url, {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      body,
    });
  } catch {
    void reader.cancel().catch(() => {});
    return new Response("Request body unavailable", {
      status: 408,
      headers: { Connection: "close" },
    });
  } finally {
    clearTimeout(timer);
  }
}
