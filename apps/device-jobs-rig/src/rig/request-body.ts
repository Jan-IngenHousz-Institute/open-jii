import type { IncomingMessage } from "node:http";
import { buffer } from "node:stream/consumers";

const CRLF = "\r\n";

/**
 * The body of an SDK request. An upload from a stream arrives in the `aws-chunked` encoding, with
 * its checksum in a trailer.
 */
export class RequestBody {
  private constructor(
    readonly bytes: Buffer,
    readonly trailers: Record<string, string>,
  ) {}

  static async read(request: IncomingMessage): Promise<RequestBody> {
    const raw = await buffer(request);
    const isChunked = String(request.headers["x-amz-content-sha256"]).startsWith("STREAMING-");

    return isChunked ? RequestBody.decodeChunks(raw) : new RequestBody(raw, {});
  }

  private static decodeChunks(raw: Buffer): RequestBody {
    const chunks: Buffer[] = [];
    let offset = 0;

    for (;;) {
      const lineEnd = raw.indexOf(CRLF, offset);
      const size = Number.parseInt(raw.toString("latin1", offset, lineEnd), 16);
      const start = lineEnd + CRLF.length;

      if (!(size > 0)) {
        return new RequestBody(Buffer.concat(chunks), RequestBody.readTrailers(raw, start));
      }

      chunks.push(raw.subarray(start, start + size));
      offset = start + size + CRLF.length;
    }
  }

  private static readTrailers(raw: Buffer, start: number): Record<string, string> {
    const lines = raw.toString("latin1", start).split(CRLF).filter(Boolean);

    return Object.fromEntries(
      lines.map((line) => {
        const colon = line.indexOf(":");
        return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
      }),
    );
  }
}
