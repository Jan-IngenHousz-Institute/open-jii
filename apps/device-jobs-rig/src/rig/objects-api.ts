import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";

import { ObjectStore } from "./object-store.ts";
import type { StoredObject } from "./object-store.ts";
import { RequestBody } from "./request-body.ts";

const CHECKSUM_HEADER = "x-amz-checksum-";
const BUCKET_HOST = /^(.+)\.localhost(?::\d+)?$/;

/** S3's PutObject and HeadObject. The client names the bucket in the path or in the host. */
export class ObjectsApi {
  constructor(private readonly objects: ObjectStore) {}

  async handle(request: IncomingMessage, url: URL, response: ServerResponse): Promise<void> {
    const [, bucket] = BUCKET_HOST.exec(request.headers.host ?? "") ?? [];
    const path = decodeURIComponent(bucket ? bucket + url.pathname : url.pathname.slice(1));

    if (request.method === "PUT") {
      return this.put(request, path, response);
    }
    if (request.method === "HEAD") {
      request.resume();
      return this.head(request, path, response);
    }

    request.resume();
    ObjectsApi.refuse(response, 501, "NotImplemented", "The rig puts and heads objects only.");
  }

  private async put(
    request: IncomingMessage,
    path: string,
    response: ServerResponse,
  ): Promise<void> {
    const { bytes, trailers } = await RequestBody.read(request);
    const mustBeNew = request.headers["if-none-match"] === "*";

    if (mustBeNew && this.objects.get(path) !== undefined) {
      ObjectsApi.refuse(response, 412, "PreconditionFailed", "The object already exists.");
      return;
    }

    const stored = this.objects.put(
      path,
      bytes,
      request.headers["content-type"] ?? "application/octet-stream",
      ObjectsApi.checksumsOf({ ...request.headers, ...trailers }),
    );
    if (stored === undefined) {
      ObjectsApi.refuse(response, 400, "BadDigest", "The checksum does not match the body.");
      return;
    }

    response.writeHead(200, { etag: stored.etag, ...ObjectsApi.checksumHeaders(stored) }).end();
  }

  private head(request: IncomingMessage, path: string, response: ServerResponse): void {
    const stored = this.objects.get(path);
    if (stored === undefined) {
      response.writeHead(404).end();
      return;
    }

    const wantsChecksums = request.headers["x-amz-checksum-mode"] === "ENABLED";
    response
      .writeHead(200, {
        etag: stored.etag,
        "content-length": stored.body.length,
        "content-type": stored.contentType,
        "last-modified": stored.lastModified.toUTCString(),
        ...(wantsChecksums ? ObjectsApi.checksumHeaders(stored) : {}),
      })
      .end();
  }

  private static checksumsOf(headers: OutgoingHttpHeaders): Record<string, string> {
    return Object.fromEntries(
      Object.entries(headers)
        .filter(([name]) => name.startsWith(CHECKSUM_HEADER))
        .map(([name, value]): [string, string] => [
          name.slice(CHECKSUM_HEADER.length),
          String(value),
        ])
        .filter(([algorithm]) => ObjectStore.supportsChecksum(algorithm)),
    );
  }

  private static checksumHeaders({ checksums }: StoredObject): OutgoingHttpHeaders {
    return Object.fromEntries(
      Object.entries(checksums).map(([algorithm, value]) => [CHECKSUM_HEADER + algorithm, value]),
    );
  }

  private static refuse(
    response: ServerResponse,
    status: number,
    code: string,
    message: string,
  ): void {
    response
      .writeHead(status, { "content-type": "application/xml" })
      .end(`<Error><Code>${code}</Code><Message>${message}</Message></Error>`);
  }
}
