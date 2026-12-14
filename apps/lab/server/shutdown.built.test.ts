import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, it } from "vitest";

it.runIf(process.env.BUILT_SERVER_ORIGIN)(
  "drains the built server and releases the active pool on SIGTERM",
  async () => {
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const address = socket.address();
    socket.close();
    if (!address || typeof address === "string" || !process.env.TEST_DATABASE_URL)
      throw new Error("Missing local database or port");
    const origin = `http://127.0.0.1:${address.port}`;
    const child = spawn(
      process.execPath,
      ["--import", "./e2e/ci-server.mjs", ".output/server/index.mjs"],
      {
        env: {
          PATH: process.env.PATH,
          BUILT_SERVER_ORIGIN: origin,
          DATABASE_URL: process.env.TEST_DATABASE_URL,
          DB_IDLE_TIMEOUT_SECONDS: "60",
        },
        stdio: "ignore",
      },
    );
    const exited = once(child, "exit");
    try {
      await expect
        .poll(
          async () => {
            const response = await fetch(origin + "/api/health", {
              signal: AbortSignal.timeout(1000),
            }).catch(() => null);
            return response?.ok && (await response.json()).db;
          },
          { timeout: 10000 },
        )
        .toBe(true);
      child.kill("SIGTERM");
      await expect(Promise.race([exited, sleep(5000, "timeout", { ref: false })])).resolves.toEqual(
        [0, null],
      );
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    }
  },
);
