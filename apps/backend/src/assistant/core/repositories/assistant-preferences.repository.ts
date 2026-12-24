import { Inject, Injectable } from "@nestjs/common";

import type { AssistantPreferences } from "@repo/api/domains/assistant/assistant.schema";
import { assistantPreferences, eq } from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { holdOpenAccount } from "../hold-open-account";

/** Until the researcher chooses. The column has the same default, for a row made for the memory. */
const ALLOWS_CHANGES_AT_START = true;

@Injectable()
export class AssistantPreferencesRepository {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  find(userId: string): Promise<Result<AssistantPreferences>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ allowChanges: assistantPreferences.allowChanges })
        .from(assistantPreferences)
        .where(eq(assistantPreferences.userId, userId));
      return rows.at(0) ?? { allowChanges: ALLOWS_CHANGES_AT_START };
    });
  }

  /**
   * Holds the setting until the transaction ends, so a change to it comes before or after. Lock the
   * account first: that holds it also while the researcher has no row yet.
   */
  async holdAllowsChanges(tx: Transaction, userId: string): Promise<boolean> {
    const rows = await tx
      .select({ allowChanges: assistantPreferences.allowChanges })
      .from(assistantPreferences)
      .where(eq(assistantPreferences.userId, userId))
      .for("share");
    return rows.at(0)?.allowChanges ?? ALLOWS_CHANGES_AT_START;
  }

  save(
    userId: string,
    { allowChanges }: AssistantPreferences,
  ): Promise<Result<AssistantPreferences>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // A write that is being reserved shares the account, and has read the setting before.
        await holdOpenAccount(tx, userId, "update");
        await tx.insert(assistantPreferences).values({ userId, allowChanges }).onConflictDoUpdate({
          target: assistantPreferences.userId,
          set: { allowChanges },
        });
        return { allowChanges };
      }),
    );
  }
}
