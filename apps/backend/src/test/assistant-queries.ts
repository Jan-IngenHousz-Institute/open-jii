import { Inject, Injectable } from "@nestjs/common";
import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";

import type { DatabaseInstance } from "@repo/database";

import { assistantRead } from "../common/utils/private-read";

// Drizzle uses postgres.js unsafe() for parameterized reads and doesn't expose cancel().
@Injectable()
export class AssistantQueries implements OnModuleInit, OnModuleDestroy {
  private readonly client: DatabaseInstance["$client"];
  private readonly original: DatabaseInstance["$client"]["unsafe"];

  constructor(@Inject("DATABASE") database: DatabaseInstance) {
    this.client = database.$client;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- The proxy forwards the receiver and restores the original method.
    this.original = this.client.unsafe;
  }

  onModuleInit() {
    this.client.unsafe = new Proxy(this.original, {
      apply(target, receiver, args: Parameters<DatabaseInstance["$client"]["unsafe"]>) {
        const signal = assistantRead.getStore();
        signal?.throwIfAborted();
        const query = Reflect.apply(target, receiver, args);
        if (signal) {
          const cancel = () => query.cancel();
          const done = () => signal.removeEventListener("abort", cancel);
          signal.addEventListener("abort", cancel, { once: true });
          // Calling query.then() itself starts a lazy query before Drizzle can select values().
          void Promise.prototype.then.call(query, done, done);
        }
        return query;
      },
    });
  }

  onModuleDestroy() {
    this.client.unsafe = this.original;
  }
}
