import { EventEmitter } from "node:events";
import { createServer } from "node:https";
import type { Server } from "node:https";

import type { KeyAndCertificate } from "../certificates/certificate-authority.ts";
import type { ObjectStore } from "./object-store.ts";

interface DownloadEvents {
  /** The path of an image that was handed out. */
  download: [string];
}

/** Serves an image to whoever holds a link the rig signed. */
export class DownloadEndpoint extends EventEmitter<DownloadEvents> {
  readonly server: Server;

  constructor(objects: ObjectStore, { key, certificate }: KeyAndCertificate) {
    super();
    this.server = createServer({ key, cert: certificate }, (request, response) => {
      const url = new URL(request.url ?? "/", "https://localhost");
      const path = decodeURIComponent(url.pathname.slice(1));

      if (!objects.admits(path, url.searchParams)) {
        response.writeHead(403).end();
        return;
      }

      const stored = objects.get(path);
      if (stored === undefined) {
        response.writeHead(404).end();
        return;
      }

      this.emit("download", path);
      response
        .writeHead(200, {
          "content-type": stored.contentType,
          "content-length": stored.body.length,
        })
        .end(stored.body);
    });
  }
}
