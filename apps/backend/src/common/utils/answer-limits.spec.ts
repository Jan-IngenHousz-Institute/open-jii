import axios from "axios";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";

import { answerLimits } from "./answer-limits";

describe("answerLimits", () => {
  let server: Server | undefined;

  const get = async (listener: RequestListener, timeoutMs = 5000) => {
    const started = createServer(listener);
    server = started;
    await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
    const { port } = started.address() as AddressInfo;
    return axios.get(`http://127.0.0.1:${port}/`, answerLimits(timeoutMs));
  };

  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  it("lets an ordinary answer through", async () => {
    await expect(get((_request, response) => response.end("fine"))).resolves.toMatchObject({
      data: "fine",
    });
  });

  it("stops an answer that keeps trickling in", async () => {
    let drip: NodeJS.Timeout | undefined;

    await expect(
      get((_request, response) => {
        drip = setInterval(() => response.write("x"), 20);
      }, 200),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    clearInterval(drip);
  });

  it("stops an answer that is too large", async () => {
    await expect(
      get((_request, response) => response.end(Buffer.alloc(21 * 1024 * 1024))),
    ).rejects.toThrow(/maxContentLength/);
  });

  it("follows no redirect", async () => {
    let requests = 0;

    await expect(
      get((_request, response) => {
        requests += 1;
        response.writeHead(302, { location: "/elsewhere" }).end();
      }),
    ).rejects.toMatchObject({ response: { status: 302 } });
    expect(requests).toBe(1);
  });
});
