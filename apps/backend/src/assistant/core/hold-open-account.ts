import { isLivingUser, lockUserAccount } from "@repo/database";
import type { Transaction } from "@repo/database";

import { AppError } from "../../common/utils/fp-utils";

/** Account closure takes the same lock, so it either sweeps what `tx` writes or is refused here. */
export async function holdOpenAccount(
  tx: Transaction,
  userId: string,
  mode: "share" | "update" = "share",
): Promise<void> {
  if (!(await lockUserAccount(tx, userId, mode)) || !(await isLivingUser(tx, userId))) {
    throw AppError.forbidden("This account is closed");
  }
}
