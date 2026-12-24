import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { buffer } from "node:stream/consumers";

/** `timeout_ms` in the firmware's HTTP client. */
const TIMEOUT_MS = 20_000;

/** A download that ended without an image. The message is what the firmware reports for it. */
export class DownloadError extends Error {}

/**
 * Fetches an image over TLS, trusting the given authorities, or the public ones if there are none.
 * The firmware follows a redirect. This does not, since no link to the store redirects.
 */
export class ImageDownload {
  constructor(private readonly authorities: string[] | undefined) {}

  async fetch(url: string): Promise<Buffer> {
    const response = await this.request(url);

    if (response.statusCode !== 200) {
      response.resume();
      throw new DownloadError("ESP_FAIL");
    }

    try {
      return await buffer(response);
    } catch {
      throw new DownloadError("ESP_FAIL");
    }
  }

  private request(url: string): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const request = get(url, { ca: this.authorities, timeout: TIMEOUT_MS }, resolve);

      request.on("timeout", () => request.destroy(new Error("Timed out")));
      request.on("error", () => reject(new DownloadError("ESP_ERR_HTTP_CONNECT")));
    });
  }
}
