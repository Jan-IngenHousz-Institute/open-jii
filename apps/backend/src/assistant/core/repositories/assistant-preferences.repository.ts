import { Inject, Injectable } from "@nestjs/common";

import type { AssistantPreferences } from "@repo/api/domains/assistant/assistant.schema";
import { assistantPreferences, eq, isLivingUser, lockUserAccount } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";

@Injectable()
export class AssistantPreferencesRepository {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  find(userId: string): Promise<Result<AssistantPreferences>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ allowChanges: assistantPreferences.allowChanges })
        .from(assistantPreferences)
        .where(eq(assistantPreferences.userId, userId));
      return rows.at(0) ?? { allowChanges: false };
    });
  }

  save(
    userId: string,
    { allowChanges }: AssistantPreferences,
  ): Promise<Result<AssistantPreferences>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // Account closure takes the same lock, so it either sweeps this row or refuses it.
        if (!(await lockUserAccount(tx, userId)) || !(await isLivingUser(tx, userId))) {
          throw AppError.forbidden("This account is closed");
        }
        await tx.insert(assistantPreferences).values({ userId, allowChanges }).onConflictDoUpdate({
          target: assistantPreferences.userId,
          set: { allowChanges },
        });
        return { allowChanges };
      }),
    );
  }
}
