import { Injectable, Module } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import type { NestApplicationContext } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { vi } from "vitest";

import { DATABASE_SHUTDOWN_TIMEOUT_SECONDS, DatabaseModule } from "./database.module";

describe("DatabaseModule", () => {
  const events: string[] = [];
  const end = vi.fn(() => {
    events.push("pool ended");
    return Promise.resolve();
  });

  @Injectable()
  class Worker implements OnApplicationShutdown {
    async onApplicationShutdown() {
      await new Promise((resolve) => setTimeout(resolve, 10));
      events.push("worker drained");
    }
  }

  @Module({ providers: [Worker] })
  class WorkerModule {}

  async function start() {
    const module = await Test.createTestingModule({ imports: [DatabaseModule, WorkerModule] })
      .overrideProvider("DATABASE")
      .useValue({ $client: { end } })
      .compile();
    const app = module.createNestApplication({ logger: false });
    await app.init();
    return app;
  }

  beforeEach(() => {
    events.length = 0;
    end.mockClear();
  });

  it("ends the pool on a shutdown signal, after the other modules have shut down", async () => {
    const app = await start();

    // What the listener `enableShutdownHooks` registers calls, before it re-raises the signal.
    await (app as unknown as NestApplicationContext).close("SIGTERM");

    expect(end).toHaveBeenCalledWith({ timeout: DATABASE_SHUTDOWN_TIMEOUT_SECONDS });
    expect(events).toEqual(["worker drained", "pool ended"]);
  });

  it("keeps the pool when the application is closed without a signal", async () => {
    const app = await start();

    await app.close();

    expect(end).not.toHaveBeenCalled();
  });
});
