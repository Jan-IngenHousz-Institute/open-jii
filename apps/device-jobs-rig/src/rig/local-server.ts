import { once } from "node:events";
import type { Server } from "node:net";

const LOOPBACK = "127.0.0.1";

/** Starts a server for this machine only and answers the port it got. */
export async function listenLocally(server: Server, port: number): Promise<number> {
  server.listen(port, LOOPBACK);
  await once(server, "listening");

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The server listens on no port.");
  }
  return address.port;
}
