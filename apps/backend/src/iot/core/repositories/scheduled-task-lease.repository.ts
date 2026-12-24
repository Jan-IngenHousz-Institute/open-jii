import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { and, eq, scheduledTaskLeases, sql } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";

export interface TaskLease {
  taskName: string;
  holder: string;
}

const DATABASE_NOW = sql`(now() AT TIME ZONE 'UTC')`;

/**
 * Lets one copy of the backend run a scheduled task that calls services outside Postgres. Every
 * comparison uses the database clock, since the copies' own clocks may differ.
 */
@Injectable()
export class ScheduledTaskLeaseRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /**
   * Takes the task's lease, or nothing while another copy's is younger than `leaseMs`. A lease is
   * never given back: it runs out, so a copy whose schedule fires a little later still finds it
   * taken, and a crashed copy's is free again after `leaseMs`.
   */
  async claim(taskName: string, leaseMs: number): Promise<Result<TaskLease | null>> {
    return tryCatch(async () => {
      const claimed = await this.database
        .insert(scheduledTaskLeases)
        .values({ taskName, holder: randomUUID(), claimedAt: DATABASE_NOW })
        .onConflictDoUpdate({
          target: scheduledTaskLeases.taskName,
          set: { holder: sql`excluded.holder`, claimedAt: sql`excluded.claimed_at` },
          setWhere: sql`${scheduledTaskLeases.claimedAt}
            <= ${DATABASE_NOW} - make_interval(secs => ${leaseMs / 1000})`,
        })
        .returning({ taskName: scheduledTaskLeases.taskName, holder: scheduledTaskLeases.holder });

      return claimed.at(0) ?? null;
    });
  }

  /** Extends the lease from now. `false` means another copy has taken it over. */
  async renew(lease: TaskLease): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const renewed = await this.database
        .update(scheduledTaskLeases)
        .set({ claimedAt: DATABASE_NOW })
        .where(
          and(
            eq(scheduledTaskLeases.taskName, lease.taskName),
            eq(scheduledTaskLeases.holder, lease.holder),
          ),
        )
        .returning({ taskName: scheduledTaskLeases.taskName });

      return renewed.length === 1;
    });
  }
}
