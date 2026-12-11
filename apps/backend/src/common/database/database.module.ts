import { Global, Inject, Module } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";

import { db } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

/** Seconds a query in flight at shutdown may take before its connection is cut. */
export const DATABASE_SHUTDOWN_TIMEOUT_SECONDS = 5;

@Global()
@Module({
  providers: [
    {
      provide: "DATABASE",
      useValue: db,
    },
  ],
  exports: ["DATABASE"],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  /**
   * Nest shuts global modules down last, after the workers have recorded what they had in
   * flight. Only on a signal: specs close their application but share this client.
   */
  async onApplicationShutdown(signal?: string): Promise<void> {
    if (!signal) {
      return;
    }
    await this.database.$client.end({ timeout: DATABASE_SHUTDOWN_TIMEOUT_SECONDS });
  }
}
